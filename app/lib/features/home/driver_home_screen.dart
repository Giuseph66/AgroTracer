import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/widgets/send_status_bar.dart';
import '../../core/services.dart';
import '../../core/sync/outbox.dart';
import '../../core/sync/sync_service.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/shell_tabs.dart';
import '../../core/ui_profile/ui_action.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../driver/driver_data.dart';
import '../driver/driver_pages.dart';
import '../driver/trip_tracking.dart';
import '../../core/widgets/ta_icons.dart';
import '../shipment/checkpoint_screen.dart';
import '../shipment/shipment_data.dart';
import 'announcement_card.dart';
import 'home_actions.dart';

/// Início de quem só dirige: a viagem aberta, de onde, para onde, quantos, e
/// um botão para avisar. Sem rede vale a última lista, dito com essas palavras.
class DriverHomeScreen extends StatefulWidget {
  const DriverHomeScreen({super.key});

  @override
  State<DriverHomeScreen> createState() => _DriverHomeScreenState();
}

class _DriverHomeScreenState extends State<DriverHomeScreen> {
  AppServices? _services;
  late final TripReader _reader;
  late final DriverBook _book;
  late final AppLifecycleListener _lifecycle;
  Timer? _timer;
  TripList? _list;
  bool _fetching = false;
  bool _offline = false;
  bool _suspended = false;

  /// Como estava o rastreio da viagem aberta: a voz só fala quando muda.
  TrackingState? _tracking;

  /// Viagens para as quais a pessoa já respondeu "continuar na de antes".
  Set<String> _kept = {};
  String? _asked;

  /// O que a tela diz ao abrir. Só refaz quando a viagem muda: o vaivém do
  /// sinal na estrada não pode reler a tela inteira.
  String _said = '';
  String _saidFor = '';

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_services != null) return;
    final services = _services = Services.of(context);
    _reader = TripReader(services);
    _book = DriverBook(services)..addListener(_followRule);
    _offline = services.sync.connectivity == ConnectivityState.offline;
    _suspended = services.auth.suspended;
    services.sync.addListener(_follow);
    unawaited(
      SharedPreferences.getInstance().then((prefs) {
        final kept = prefs.getStringList(_keptKey);
        if (kept != null && mounted) setState(() => _kept = kept.toSet());
      }),
    );
    services.auth.addListener(_follow);
    services.tracker
      ..addListener(_followTracking)
      ..onNothingSaved = _book.load;
    // Viagem nova sai pelo site com o celular já aberto.
    _timer = Timer.periodic(const Duration(seconds: 30), (_) {
      unawaited(_load());
      unawaited(_book.loadIfOld());
    });
    _lifecycle = AppLifecycleListener(onResume: _appear);
    unawaited(_appear());
  }

  /// O app apareceu na tela: retoma o rastreio que estava ligado (só daqui o
  /// celular deixa) e atualiza o resto.
  Future<void> _appear() async {
    unawaited(_load());
    await _book.restore();
    if (!mounted) return;
    unawaited(_services!.tracker.resume());
    await _book.load();
  }

  void _followRule() {
    final info = _book.info;
    if (info == null) return;
    unawaited(
      _services!.tracker.configure(
        enabled: info.trackingEnabled,
        intervalSeconds: info.intervalSeconds,
      ),
    );
  }

  void _followTracking() {
    final trip = _open.firstOrNull;
    if (trip == null || !mounted) return;
    _askAloud();
    final tracker = _services!.tracker;
    final state = TrackingState.of(
      tracker,
      tracker.activeShipmentId ?? trip.id,
    );
    final before = _tracking;
    _tracking = state;
    // Ficar sem internet ou sem GPS é normal na estrada: aparece, mas não fala.
    bool quiet(TrackingState? s) =>
        s == TrackingState.on ||
        s == TrackingState.searching ||
        s == TrackingState.saving;
    if (before == null || state == before || quiet(before) && quiet(state)) {
      return;
    }
    if (_services!.voice.auto) {
      unawaited(_services!.voice.speak(state.speech));
    }
  }

  String get _keptKey =>
      'traceagro.track.kept.v1.${_services!.auth.identity.actorId}';

  /// A posição vai por uma viagem e há outra aberta que a pessoa ainda não
  /// recusou: não dá para seguir calado na antiga.
  (Trip, Trip)? get _switch {
    final active = _services!.tracker.activeShipmentId;
    final open = _open;
    final old = open.where((t) => t.id == active).firstOrNull;
    final next = open
        .where((t) => t.id != active && !_kept.contains(t.id))
        .firstOrNull;
    return old == null || next == null ? null : (old, next);
  }

  Future<void> _keep(String shipmentId) async {
    setState(() => _kept = {..._kept, shipmentId});
    final prefs = await SharedPreferences.getInstance();
    await prefs.setStringList(_keptKey, _kept.toList());
  }

  static String _question(Trip old, Trip next) =>
      'Chegou outra viagem. A posição está indo pela viagem para '
      '${old.destinationName ?? 'o destino de antes'}. Trocar para a viagem '
      'para ${next.destinationName ?? 'o destino novo'}?';

  /// Fala a pergunta uma vez por viagem que chega.
  void _askAloud() {
    final ask = _switch;
    if (ask == null || _asked == ask.$2.id) return;
    _asked = ask.$2.id;
    final voice = _services!.voice;
    if (voice.auto) unawaited(voice.speak(_question(ask.$1, ask.$2)));
  }

  List<Trip> get _open => [
    ...?_list?.trips.where((trip) => trip.status == 'DISPATCHED'),
  ];

  /// Voltou o sinal ou o acesso: busca de novo sem esperar ninguém tocar.
  void _follow() {
    final services = _services!;
    final offline = services.sync.connectivity == ConnectivityState.offline;
    final suspended = services.auth.suspended;
    final back = (_offline && !offline) || (_suspended && !suspended);
    _offline = offline;
    _suspended = suspended;
    if (back) {
      unawaited(_load());
      unawaited(_book.load());
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _lifecycle.dispose();
    _services?.sync.removeListener(_follow);
    _services?.auth.removeListener(_follow);
    if (_services?.tracker case final tracker?) {
      tracker.removeListener(_followTracking);
      // Na troca de estilo a tela nova nasce antes de esta sair.
      if (tracker.onNothingSaved == _book.load) tracker.onNothingSaved = null;
    }
    _book
      ..removeListener(_followRule)
      ..dispose();
    _reader.close();
    super.dispose();
  }

  Future<void> _load() async {
    if (_fetching || !mounted) return;
    setState(() => _fetching = true);
    if (_list == null) {
      final old = await _reader.cached();
      if (mounted && old.known) setState(() => _list = old);
    }
    final fresh = await _reader.fetch();
    if (!mounted) return;
    setState(() {
      _list = fresh;
      _fetching = false;
    });
    _followTracking();
    // Só a lista que veio do servidor diz que a viagem acabou.
    if (fresh.problem == null) {
      unawaited(_services!.tracker.follow({for (final t in _open) t.id}));
    }
  }

  static String _greeting(DateTime now) =>
      now.hour < 12 ? 'Bom dia' : (now.hour < 18 ? 'Boa tarde' : 'Boa noite');

  /// Último aviso desta viagem anotado no aparelho (a fila é do mais novo).
  OutboxEntry? _lastAlert(String shipmentId) => _services!.outbox.entries
      .where(
        (e) =>
            e.kind.wireName == 'SHIPMENT_CHECKPOINT' &&
            e.envelope.payload['shipmentId'] == shipmentId,
      )
      .firstOrNull;

  @override
  Widget build(BuildContext context) {
    final services = _services!;
    final t = Theme.of(context).textTheme;
    final guided = UiProfileScope.styleOf(context).isGuided;

    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) => ListenableBuilder(
        listenable: Listenable.merge([
          services.sync,
          services.auth,
          services.tracker,
          _book,
        ]),
        builder: (context, _) {
          final list = _list;
          final open = _open;
          final problem = list?.problem;
          final (IconData icon, String text) = switch (problem) {
            _ when list == null => (
              driverTripAction.icon,
              'Procurando sua viagem.',
            ),
            null => (driverTripAction.icon, 'Nenhuma viagem agora.'),
            TripProblem.offline => (
              Icons.cloud_off,
              list.known
                  ? 'Sem internet. Na última vez não tinha viagem.'
                  : 'Sem internet. Não sei se tem viagem.',
            ),
            TripProblem.server => (
              Icons.cloud_off,
              'Não consegui buscar sua viagem.',
            ),
          };
          final name = services.auth.identity.actorName.split(' ').first;
          final hello = _greeting(DateTime.now());
          final greeting = name.isEmpty ? '$hello.' : '$hello, $name.';
          final trips = open.isEmpty
              ? '$greeting $text'
              : '$greeting ${open.map(_spoken).join(' ')}';
          String tracking(Trip trip) => _tracked(trip)
              ? '${TrackingState.of(services.tracker, trip.id).speech} '
              : '';
          final speech = open.isEmpty
              ? trips
              : '$trips ${open.map(tracking).join()}'
                    'Se parar ou der problema, toque em Avisar da viagem.';
          if (_saidFor != trips) {
            _saidFor = trips;
            _said = speech;
          }

          return AutoSpeak(
            text: _said,
            child: SafeArea(
              child: ListView(
                padding: const EdgeInsets.all(TaSpace.md),
                children: [
                  GuidedWidth(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(greeting, style: t.titleLarge),
                            ),
                            const SizedBox(width: TaSpace.sm),
                            ListenButton(speech, onDark: false),
                          ],
                        ),
                        const SizedBox(height: TaSpace.md),
                        const AnnouncementCard(),
                        if (open.isEmpty)
                          Padding(
                            padding: const EdgeInsets.symmetric(
                              vertical: TaSpace.lg,
                            ),
                            child: Column(
                              children: [
                                Icon(icon, size: 160, color: TaColors.inkSoft),
                                const SizedBox(height: TaSpace.md),
                                Text(
                                  text,
                                  textAlign: TextAlign.center,
                                  style: t.titleLarge,
                                ),
                                if (list == null) ...[
                                  const SizedBox(height: TaSpace.md),
                                  const CircularProgressIndicator(),
                                ],
                              ],
                            ),
                          )
                        else if (problem != null) ...[
                          Text(
                            problem == TripProblem.offline
                                ? 'Sem internet. Viagem da última vez.'
                                : 'Não consegui atualizar a viagem.',
                            style: t.titleMedium,
                          ),
                          const SizedBox(height: TaSpace.sm),
                        ],
                        if (_switch case (final old, final next)) ...[
                          _SwitchTrip(
                            question: _question(old, next),
                            onSwitch: () {
                              unawaited(_keep(old.id));
                              unawaited(services.tracker.turnOn(next.id));
                            },
                            onKeep: () => unawaited(_keep(next.id)),
                          ),
                          const SizedBox(height: TaSpace.md),
                        ],
                        for (final trip in open) ...[
                          _OpenTrip(
                            key: ValueKey('driver-trip-${trip.id}'),
                            trip: trip,
                            speech: '${_spoken(trip)} ${tracking(trip)}'.trim(),
                            lastAlert: _lastAlert(trip.id),
                            tracked: _tracked(trip),
                          ),
                          const SizedBox(height: TaSpace.md),
                        ],
                        if (list != null &&
                            (problem != null || open.isEmpty)) ...[
                          OutlinedButton.icon(
                            key: const ValueKey('driver-reload'),
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(0, 88),
                            ),
                            onPressed: _fetching
                                ? null
                                : () {
                                    unawaited(_load());
                                    unawaited(_book.load());
                                  },
                            icon: const Icon(Icons.refresh),
                            label: const Text('Buscar de novo'),
                          ),
                          const SizedBox(height: TaSpace.md),
                        ],
                        if (_book.info != null ||
                            _book.problem != DriverProblem.missing) ...[
                          const SizedBox(height: TaSpace.md),
                          GuidedRow(
                            key: const ValueKey('driver-trips'),
                            icon: TaIcons.truck,
                            label: 'Minhas viagens',
                            onTap: () => _show(DriverTripsScreen(book: _book)),
                          ),
                          const SizedBox(height: TaSpace.md),
                          GuidedRow(
                            key: const ValueKey('driver-data'),
                            icon: Icons.badge_outlined,
                            label: 'Meus dados',
                            onTap: () => _show(DriverDataScreen(book: _book)),
                          ),
                        ],
                        // No Passo a passo não há barra embaixo.
                        if (guided) ...[
                          const SizedBox(height: TaSpace.md),
                          GuidedRow(
                            key: const ValueKey('driver-pending'),
                            icon: Icons.pending_actions_outlined,
                            label: 'Pendências',
                            onTap: () => ShellTabs.maybeOf(
                              context,
                            )?.select(ShellTab.pending),
                          ),
                          const SizedBox(height: TaSpace.md),
                          GuidedRow(
                            key: const ValueKey('driver-settings'),
                            icon: Icons.settings_outlined,
                            label: 'Ajustes',
                            onTap: () => ShellTabs.maybeOf(
                              context,
                            )?.select(ShellTab.settings),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SendStatusBar(),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  /// API antiga não conta a regra do rastreio nem recebe a posição.
  bool _tracked(Trip trip) =>
      _book.info != null || _services!.tracker.activeShipmentId == trip.id;

  void _show(Widget screen) => unawaited(
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => screen)),
  );

  static String _spoken(Trip trip) => [
    'Sua viagem',
    if (trip.destinationName != null) 'Para ${trip.destinationName}',
    if (trip.originName != null) 'Saiu de ${trip.originName}',
    animalCountWords(trip.animalCount),
    '',
  ].join('. ').trim();
}

class _SwitchTrip extends StatelessWidget {
  const _SwitchTrip({
    required this.question,
    required this.onSwitch,
    required this.onKeep,
  });

  final String question;
  final VoidCallback onSwitch;
  final VoidCallback onKeep;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return TaCard(
      key: const ValueKey('driver-switch-trip'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(TaIcons.truck, size: 56, color: TaColors.clay),
              const SizedBox(width: TaSpace.md),
              Expanded(child: Text('Trocar de viagem?', style: t.titleLarge)),
              ListenButton(question, onDark: false),
            ],
          ),
          const SizedBox(height: TaSpace.sm),
          Text(question, style: t.titleMedium),
          const SizedBox(height: TaSpace.md),
          FilledButton.icon(
            key: const ValueKey('switch-yes'),
            style: FilledButton.styleFrom(minimumSize: const Size(0, 80)),
            onPressed: onSwitch,
            icon: const Icon(Icons.swap_horiz),
            label: const Text('Trocar para a nova'),
          ),
          const SizedBox(height: TaSpace.sm),
          OutlinedButton(
            key: const ValueKey('switch-no'),
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 64)),
            onPressed: onKeep,
            child: const Text('Continuar na de antes'),
          ),
        ],
      ),
    );
  }
}

class _OpenTrip extends StatelessWidget {
  const _OpenTrip({
    super.key,
    required this.trip,
    required this.speech,
    required this.lastAlert,
    required this.tracked,
  });

  final Trip trip;
  final String speech;
  final OutboxEntry? lastAlert;
  final bool tracked;

  /// O que mostrar na barreira: placa e guia, sempre em letra de código.
  Widget _code(BuildContext context, String word, String code) {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(word, style: t.titleMedium!.copyWith(color: TaColors.inkSoft)),
        Text(
          code,
          style: t.labelMedium!.copyWith(
            fontSize: 24,
            fontWeight: FontWeight.w700,
            color: TaColors.ink,
          ),
        ),
      ],
    );
  }

  Widget _place(BuildContext context, String word, String name) {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(word, style: t.titleMedium!.copyWith(color: TaColors.inkSoft)),
        Text(name, style: t.headlineMedium),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final alert = lastAlert;
    return TaCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(driverTripAction.icon, size: 72, color: TaColors.sky),
              const SizedBox(width: TaSpace.md),
              Expanded(
                child: Text.rich(
                  TextSpan(
                    text: '${trip.animalCount}',
                    style: t.displayMedium,
                    children: [
                      // Menor que o número, para a palavra não partir.
                      TextSpan(
                        text: trip.animalCount == 1 ? ' animal' : ' animais',
                        style: t.titleLarge,
                      ),
                    ],
                  ),
                ),
              ),
              ListenButton(speech, onDark: false),
            ],
          ),
          if (trip.originName != null) ...[
            const SizedBox(height: TaSpace.sm),
            _place(context, 'De', trip.originName!),
          ],
          if (trip.destinationName != null) ...[
            const SizedBox(height: TaSpace.sm),
            _place(context, 'Para', trip.destinationName!),
          ],
          if (tracked) ...[
            const SizedBox(height: TaSpace.md),
            TrackingPanel(trip: trip),
          ],
          if (alert != null) ...[
            const SizedBox(height: TaSpace.sm),
            Text(
              'Aviso: '
              '${checkpointLabel(alert.envelope.payload['kind'], alert.envelope.payload['reason'])}',
              style: t.titleMedium,
            ),
            Align(
              alignment: Alignment.centerLeft,
              child: SyncBadge(alert.state),
            ),
          ],
          const SizedBox(height: TaSpace.md),
          FilledButton.icon(
            key: ValueKey('alert-${trip.id}'),
            style: FilledButton.styleFrom(minimumSize: const Size(0, 104)),
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => CheckpointScreen(trip: trip),
              ),
            ),
            icon: const Icon(Icons.campaign, size: 40),
            label: Text(driverTripAction.label, textAlign: TextAlign.center),
          ),
          if (trip.vehiclePlate != null || trip.gtaNumber != null) ...[
            const SizedBox(height: TaSpace.md),
            Wrap(
              spacing: TaSpace.lg,
              runSpacing: TaSpace.sm,
              children: [
                if (trip.vehiclePlate != null)
                  _code(context, 'Placa', trip.vehiclePlate!),
                if (trip.gtaNumber != null)
                  _code(context, 'Guia (GTA)', trip.gtaNumber!),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
