import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import '../../core/theme/tokens.dart';
import '../../core/services.dart';
import '../../core/sync/outbox.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import 'checkpoint_screen.dart';
import 'loading_screen.dart';
import 'receive_screen.dart';
import 'shipment_data.dart';
import 'trip_status.dart';

/// Doc 7 §3 "Movimentações — receber", cruzado com o catálogo da API (D5).
/// Receber fecha o que está aberto: plano nenhum tira.
const receiveAccess = UiAccess(
  permissions: {'field.operate', 'shipment.receive'},
  roles: {'OPER', 'PROD', 'TECN', 'FRIG'},
  legacyRoles: {'OPER', 'PROD', 'TECN', 'FRIG'},
);

/// Quem avisa da viagem: os papéis que a API aceita (`FIELD_ROLES`).
const _alertAccess = UiAccess(
  permissions: {'field.operate'},
  roles: {'OPER', 'PROD', 'TECN'},
  legacyRoles: {'OPER', 'PROD', 'TECN'},
);

const _newOnWeb = 'Embarque novo se monta no site.';

/// Acompanhar e receber gado. Montar, expedir e GTA ficam no site.
class ShipmentScreen extends StatefulWidget {
  const ShipmentScreen({super.key, this.client});

  /// Só para teste.
  final http.Client? client;

  @override
  State<ShipmentScreen> createState() => _ShipmentScreenState();
}

class _ShipmentScreenState extends State<ShipmentScreen> {
  TripReader? _reader;
  TripList? _list;
  bool _loading = true;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_reader != null) return;
    _reader = TripReader(Services.of(context), client: widget.client);
    _load();
  }

  @override
  void dispose() {
    _reader?.close();
    super.dispose();
  }

  Future<void> _load() async {
    final reader = _reader!;
    setState(() => _loading = true);
    final old = await reader.cached();
    if (!mounted) return;
    if (old.known) setState(() => _list = old);
    final fresh = await reader.fetch();
    if (!mounted) return;
    setState(() {
      _list = fresh;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) {
        final list = _list;
        // Na estrada primeiro: é o que pede alguém.
        final all = list?.trips ?? const <Trip>[];
        final groups = [
          ('Na estrada', [...all.where((t) => t.status == 'DISPATCHED')]),
          ('Em preparo', [...all.where((t) => t.isDraft)]),
          (
            'Já passaram',
            [...all.where((t) => t.status != 'DISPATCHED' && !t.isDraft)],
          ),
        ].where((group) => group.$2.isNotEmpty).toList();
        final trips = [for (final (_, some) in groups) ...some];
        final drafts = trips.where((t) => t.isDraft).length;
        final onRoad = trips
            .where(
              (t) =>
                  t.status == 'DISPATCHED' && _queued(services, t.id) == null,
            )
            .length;

        // A voz diz o mesmo que a tela: quem não lê também precisa saber
        // que "sem internet" não é "não tem".
        final offline = list?.problem == TripProblem.offline;
        final String? state = trips.isEmpty
            ? _loading
                  ? 'Procurando embarques.'
                  : list!.problem == null
                  ? 'Nenhum embarque.'
                  : offline
                  ? 'Sem internet. Não sei se tem embarque.'
                  : 'Não consegui buscar os embarques.'
            : list!.problem == null
            ? null
            : offline
            ? 'Sem internet. Lista da última vez.'
            : 'Não consegui atualizar a lista.';
        // Lista baixada sem os animais de um caminhão: dá para tentar de novo.
        final incomplete = trips.any(
          (t) =>
              t.status == 'DISPATCHED' &&
              t.destinationPropertyId == services.herd.propertyId &&
              t.animals == null,
        );

        return GuidedPage(
          title: 'Embarques',
          question: 'Gado na estrada',
          hint: _newOnWeb,
          speech: [
            ?state,
            if (trips.isNotEmpty)
              '$onRoad ${onRoad == 1 ? 'embarque' : 'embarques'} na estrada.',
            if (drafts > 0) '$drafts em preparo.',
            _newOnWeb,
          ].join(' '),
          children: [
            if (trips.isEmpty)
              _BigState(
                icon: _loading || list!.problem == null
                    ? TaIcons.truck
                    : Icons.cloud_off,
                text: state!,
                busy: _loading,
              )
            else if (state != null) ...[
              _Notice(icon: Icons.cloud_off, text: state),
              const SizedBox(height: TaSpace.md),
            ],
            for (final (title, some) in groups) ...[
              if (groups.length > 1) ...[
                SectionLabel(title),
                const SizedBox(height: TaSpace.sm),
              ],
              GuidedList(
                children: [
                  for (final trip in some)
                    _TripCard(
                      key: ValueKey('trip-${trip.id}'),
                      trip: trip,
                      queued: _queued(services, trip.id),
                      canReceive: receiveAccess.allows(services.auth),
                      canAlert: _alertAccess.allows(services.auth),
                      lastAlert: _lastAlert(services, trip.id),
                      onLoad:
                          trip.isDraft && loadingAccess.allows(services.auth)
                          ? () async {
                              await Navigator.of(context).push(
                                MaterialPageRoute<void>(
                                  builder: (_) => LoadingScreen(
                                    client: widget.client,
                                    shipmentId: trip.id,
                                  ),
                                ),
                              );
                              if (mounted) await _load();
                            }
                          : null,
                      onAlert: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => CheckpointScreen(trip: trip),
                        ),
                      ),
                      // A API não confere o destino do recebimento: só a tela.
                      arrivesHere:
                          trip.destinationPropertyId ==
                          services.herd.propertyId,
                      onReceive: () async {
                        await Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) => ReceiveScreen(trip: trip),
                          ),
                        );
                        if (mounted) await _load();
                      },
                    ),
                ],
              ),
              const SizedBox(height: TaSpace.md),
            ],
            if (!_loading && (list?.problem != null || incomplete))
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
                onPressed: _load,
                icon: const Icon(Icons.refresh),
                label: const Text('Buscar de novo'),
              ),
          ],
        );
      },
    );
  }

  /// Último aviso da viagem anotado neste aparelho (a fila é do mais novo).
  OutboxEntry? _lastAlert(AppServices services, String shipmentId) => services
      .outbox
      .entries
      .where(
        (e) =>
            e.kind == EventKind.shipmentCheckpoint &&
            e.envelope.payload['shipmentId'] == shipmentId,
      )
      .firstOrNull;

  /// Chegada já anotada neste aparelho e não recusada.
  OutboxEntry? _queued(AppServices services, String shipmentId) => services
      .outbox
      .entries
      .where(
        (e) =>
            e.kind == EventKind.shipmentReceived &&
            e.envelope.payload['shipmentId'] == shipmentId &&
            !e.needsAttention,
      )
      .firstOrNull;
}

class _TripCard extends StatelessWidget {
  const _TripCard({
    super.key,
    required this.trip,
    required this.queued,
    required this.canReceive,
    required this.arrivesHere,
    required this.onReceive,
    required this.canAlert,
    required this.lastAlert,
    required this.onAlert,
    required this.onLoad,
  });

  final Trip trip;
  final OutboxEntry? queued;
  final bool canReceive;
  final bool arrivesHere;
  final VoidCallback onReceive;
  final bool canAlert;
  final OutboxEntry? lastAlert;
  final VoidCallback onAlert;

  /// Só em embarque em preparo: conferir quem sobe.
  final VoidCallback? onLoad;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    // Enquanto o servidor não responde, vale o que foi anotado aqui, com a
    // falta à vista (R16).
    var status = trip.status;
    var missing = trip.missingCount;
    if (status == 'DISPATCHED' && queued != null) {
      final read = queued!.envelope.payload['readAnimalIds'] as List;
      missing = trip.animalCount - read.length;
      status = missing > 0 ? 'RECEIVED_WITH_DISCREPANCY' : 'RECEIVED';
    }
    final (icon, word, color, background) = tripStatus(status);
    final count = trip.animalCount;
    final animals = count == 1 ? 'animal' : 'animais';
    final onRoad = status == 'DISPATCHED';
    final left = onRoad && trip.dispatchedAt != null
        ? 'Saiu ${_ago(trip.dispatchedAt!)}'
        : null;
    final from = trip.originName == null ? null : 'De: ${trip.originName}';
    final to = trip.destinationName == null
        ? null
        : 'Para: ${trip.destinationName}';

    // Cartão é um bloco só para a acessibilidade: sem isso, o Flutter quebra
    // ao mudar o cartão que ficou fora da tela.
    return Semantics(
      container: true,
      explicitChildNodes: true,
      child: TaCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Container(
                  width: 72,
                  height: 72,
                  decoration: BoxDecoration(
                    color: background,
                    borderRadius: const BorderRadius.all(TaRadius.rMd),
                  ),
                  child: Icon(TaIcons.truck, size: 48, color: color),
                ),
                const Spacer(),
                ListenButton(
                  [
                    word,
                    if (missing > 0 && status == 'RECEIVED_WITH_DISCREPANCY')
                      'Faltou $missing',
                    '$count $animals',
                    ?from,
                    ?to,
                    ?left,
                  ].join('. '),
                  onDark: false,
                ),
              ],
            ),
            const SizedBox(height: TaSpace.sm),
            Row(
              children: [
                Icon(icon, size: 34, color: color),
                const SizedBox(width: TaSpace.sm),
                Expanded(
                  child: Text(
                    word,
                    style: t.titleLarge!.copyWith(color: color),
                  ),
                ),
              ],
            ),
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: TaSpace.sm,
              children: [
                Text('$count', style: t.displayLarge!.copyWith(fontSize: 64)),
                Text(animals, style: t.titleLarge),
              ],
            ),
            if (from != null) Text(from, style: t.titleMedium),
            if (to != null) Text(to, style: t.titleMedium),
            if (left != null) Text(left, style: t.bodyLarge),
            if (status == 'RECEIVED_WITH_DISCREPANCY') ...[
              const SizedBox(height: TaSpace.sm),
              _Notice(
                icon: Icons.warning_amber_rounded,
                text: missing > 0
                    ? 'Faltou: $missing. Confira no site.'
                    : 'Confira no site.',
                alert: true,
              ),
            ],
            if (queued != null) ...[
              const SizedBox(height: TaSpace.sm),
              Align(
                alignment: Alignment.centerLeft,
                child: SyncBadge(queued!.state),
              ),
            ],
            if (lastAlert case final alert?) ...[
              const SizedBox(height: TaSpace.sm),
              Text(
                'Aviso: '
                '${checkpointLabel(alert.envelope.payload['kind'])}',
                style: t.titleMedium,
              ),
              Align(
                alignment: Alignment.centerLeft,
                child: SyncBadge(alert.state),
              ),
            ],
            if (onLoad != null) ...[
              const SizedBox(height: TaSpace.md),
              FilledButton.icon(
                key: ValueKey('load-${trip.id}'),
                style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
                onPressed: onLoad,
                icon: const Icon(TaIcons.truck, size: 32),
                label: const Text('Conferir o caminhão'),
              ),
            ],
            if (onRoad && canAlert) ...[
              const SizedBox(height: TaSpace.md),
              OutlinedButton.icon(
                key: ValueKey('alert-${trip.id}'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
                onPressed: onAlert,
                icon: const Icon(Icons.campaign_outlined, size: 32),
                label: const Text('Avisar da viagem'),
              ),
            ],
            if (onRoad && arrivesHere && canReceive) ...[
              const SizedBox(height: TaSpace.md),
              FilledButton.icon(
                style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
                onPressed: trip.animals?.isNotEmpty ?? false ? onReceive : null,
                icon: const Icon(TaIcons.gate, size: 32),
                label: const Text('Receber gado'),
              ),
              if (!(trip.animals?.isNotEmpty ?? false))
                Text(
                  'Ligue a internet para receber.',
                  textAlign: TextAlign.center,
                  style: t.bodyLarge,
                ),
            ],
          ],
        ),
      ),
    );
  }

  static String _ago(DateTime when) {
    final d = DateTime.now().difference(when);
    if (d.inHours < 1) return 'há pouco';
    if (d.inHours < 24) {
      return d.inHours == 1 ? 'há 1 hora' : 'há ${d.inHours} horas';
    }
    return d.inDays == 1 ? 'há 1 dia' : 'há ${d.inDays} dias';
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.icon, required this.text, this.alert = false});

  final IconData icon;
  final String text;
  final bool alert;

  @override
  Widget build(BuildContext context) {
    final color = alert ? TaColors.clay : TaColors.ink;
    return Container(
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: alert ? TaColors.clayBg : TaColors.paper,
        borderRadius: const BorderRadius.all(TaRadius.rMd),
      ),
      child: Row(
        children: [
          Icon(icon, size: 34, color: color),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: Text(
              text,
              style: Theme.of(
                context,
              ).textTheme.titleMedium!.copyWith(color: color),
            ),
          ),
        ],
      ),
    );
  }
}

class _BigState extends StatelessWidget {
  const _BigState({required this.icon, required this.text, this.busy = false});

  final IconData icon;
  final String text;
  final bool busy;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: TaSpace.xl),
    child: Column(
      children: [
        Icon(icon, size: 160, color: TaColors.inkSoft),
        const SizedBox(height: TaSpace.md),
        Text(
          text,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.titleLarge,
        ),
        if (busy) ...[
          const SizedBox(height: TaSpace.md),
          const CircularProgressIndicator(),
        ],
      ],
    ),
  );
}
