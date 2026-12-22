import 'dart:async';

import 'package:flutter/material.dart';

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
import '../../core/widgets/task_status_card.dart';
import '../shipment/checkpoint_screen.dart';
import '../shipment/shipment_data.dart';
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
  late final AppLifecycleListener _lifecycle;
  Timer? _timer;
  TripList? _list;
  bool _fetching = false;
  bool _offline = false;
  bool _suspended = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_services != null) return;
    final services = _services = Services.of(context);
    _reader = TripReader(services);
    _offline = services.sync.connectivity == ConnectivityState.offline;
    _suspended = services.auth.suspended;
    services.sync.addListener(_follow);
    services.auth.addListener(_follow);
    // Viagem nova sai pelo site com o celular já aberto.
    _timer = Timer.periodic(const Duration(seconds: 30), (_) => _load());
    _lifecycle = AppLifecycleListener(onResume: _load);
    _load();
  }

  /// Voltou o sinal ou o acesso: busca de novo sem esperar ninguém tocar.
  void _follow() {
    final services = _services!;
    final offline = services.sync.connectivity == ConnectivityState.offline;
    final suspended = services.auth.suspended;
    final back = (_offline && !offline) || (_suspended && !suspended);
    _offline = offline;
    _suspended = suspended;
    if (back) _load();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _lifecycle.dispose();
    _services?.sync.removeListener(_follow);
    _services?.auth.removeListener(_follow);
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
        listenable: Listenable.merge([services.sync, services.auth]),
        builder: (context, _) {
          final list = _list;
          final open = [
            ...?list?.trips.where((trip) => trip.status == 'DISPATCHED'),
          ];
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
          final speech = open.isEmpty
              ? '$greeting $text'
              : '$greeting ${open.map(_spoken).join(' ')} '
                    'Toque em Avisar da viagem.';

          return AutoSpeak(
            text: speech,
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
                        for (final trip in open) ...[
                          _OpenTrip(
                            key: ValueKey('driver-trip-${trip.id}'),
                            trip: trip,
                            speech: _spoken(trip),
                            lastAlert: _lastAlert(trip.id),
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
                            onPressed: _fetching ? null : _load,
                            icon: const Icon(Icons.refresh),
                            label: const Text('Buscar de novo'),
                          ),
                          const SizedBox(height: TaSpace.md),
                        ],
                        TaskStatusCard(
                          pending: services.outbox.pendingCount,
                          conflicts: services.outbox.conflictCount,
                          online:
                              services.sync.connectivity !=
                              ConnectivityState.offline,
                          suspended: services.auth.suspended,
                          onSend: services.sync.sync,
                          onResolve: () => ShellTabs.maybeOf(
                            context,
                          )?.select(ShellTab.pending),
                        ),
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
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  static String _spoken(Trip trip) => [
    'Sua viagem',
    if (trip.destinationName != null) 'Para ${trip.destinationName}',
    if (trip.originName != null) 'Saiu de ${trip.originName}',
    _count(trip.animalCount),
    '',
  ].join('. ').trim();
}

String _count(int n) => n == 1 ? '1 animal' : '$n animais';

class _OpenTrip extends StatelessWidget {
  const _OpenTrip({
    super.key,
    required this.trip,
    required this.speech,
    required this.lastAlert,
  });

  final Trip trip;
  final String speech;
  final OutboxEntry? lastAlert;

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
                child: Text(_count(trip.animalCount), style: t.displayMedium),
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
          if (alert != null) ...[
            const SizedBox(height: TaSpace.sm),
            Text(
              'Aviso: '
              '${checkpointKinds[alert.envelope.payload['kind']]?.label ?? ''}',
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
        ],
      ),
    );
  }
}
