import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import '../animal/animal_screen.dart';
import '../animals/animals_screen.dart';
import '../shipment/shipment_screen.dart';

/// Caminhões que vêm para cá e ainda não foram conferidos neste aparelho.
Iterable<Shipment> arrivingShipments(AppServices services) {
  final recorded = {
    for (final entry in services.outbox.entries)
      if (entry.kind == EventKind.shipmentReceived) entry.envelope.subjectId,
  };
  return services.herd.shipments.where(
    (s) =>
        s.isArrivingAt(services.herd.propertyId) &&
        !recorded.contains(s.shipmentId),
  );
}

/// Alertas: só o que o aparelho já sabe de fato — registro recusado, carência
/// ativa e embarque esperando recebimento, nesta ordem de gravidade. Nada
/// estimado nem de exemplo (D3, AGENTS §2.5-4).
class AlertsScreen extends StatelessWidget {
  const AlertsScreen({
    super.key,
    this.onOpenPending,
    this.canOpenShipments = false,
  });

  /// Leva à aba de pendências do shell (fecha as telas por cima antes).
  final VoidCallback? onOpenPending;

  /// Só quem pode abrir embarques ganha o atalho.
  final bool canOpenShipments;

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) => ListenableBuilder(
        listenable: services.herd,
        builder: (context, _) => _build(context, services),
      ),
    );
  }

  Widget _build(BuildContext context, AppServices services) {
    final herd = services.herd;
    final conflicts = services.outbox.conflictCount;
    final withdrawals = animalsInWithdrawal(herd);
    final awaiting = arrivingShipments(services).length;

    final alerts = <_Alert>[
      if (conflicts > 0)
        _Alert(
          icon: Icons.report_problem_outlined,
          color: TaColors.clay,
          sentence: conflicts == 1
              ? '1 registro não foi aceito.'
              : '$conflicts registros não foram aceitos.',
          action: 'Ver problema',
          onTap: onOpenPending == null
              ? null
              : () {
                  Navigator.of(context).popUntil((route) => route.isFirst);
                  onOpenPending!();
                },
        ),
      if (withdrawals.isNotEmpty)
        _Alert(
          icon: TaIcons.medicine,
          color: TaColors.clay,
          spoken: withdrawals.length == 1
              ? 'Brinco ${withdrawals.first.visualTagNumber.split('').join(' ')} '
                    'em remédio. Não pode mandar para abate.'
              : null,
          sentence: withdrawals.length == 1
              ? 'Brinco ${withdrawals.first.visualTagNumber} em remédio. '
                    'Não pode mandar para abate até '
                    '${dayFmt.format(withdrawals.first.withdrawalUntil!)}.'
              : '${withdrawals.length} animais em remédio. '
                    'Não pode mandar para abate.',
          action: withdrawals.length == 1 ? 'Ver animal' : 'Ver animais',
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute(
              builder: (_) => withdrawals.length == 1
                  ? AnimalScreen(animal: withdrawals.first)
                  : const WithdrawalAnimalsScreen(),
            ),
          ),
        ),
      if (awaiting > 0)
        _Alert(
          icon: TaIcons.truck,
          color: TaColors.sky,
          sentence: awaiting == 1
              ? '1 embarque esperando chegada.'
              : '$awaiting embarques esperando chegada.',
          action: 'Conferir chegada',
          onTap: canOpenShipments
              ? () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => const ShipmentScreen()),
                )
              : null,
        ),
    ];

    // Sem alerta tem duas leituras: está tudo bem, ou o aparelho ainda não
    // tem o rebanho para saber.
    final unknown = !herd.loadedFromServer && herd.animals.isEmpty;
    final (IconData, String, String) state = alerts.isNotEmpty
        ? (Icons.notifications_active, 'Veja os avisos', '')
        : herd.loading && herd.animals.isEmpty
        ? (Icons.downloading, 'Baixando os animais', '')
        : unknown
        ? (
            Icons.cloud_off_outlined,
            'Ainda não sei',
            'A lista não chegou. Ligue a internet uma vez.',
          )
        : (Icons.check_circle, 'Tudo certo', 'Nenhum aviso agora.');

    return GuidedPage(
      title: 'Alertas',
      question: state.$2,
      speech: [
        state.$2,
        if (state.$3.isNotEmpty) state.$3,
        for (final a in alerts) a.spoken ?? a.sentence,
      ].join('. ').replaceAll('..', '.'),
      children: [
        if (alerts.isEmpty) ...[
          Icon(
            state.$1,
            size: 160,
            color: unknown ? TaColors.inkSoft : TaColors.sage,
          ),
          if (state.$3.isNotEmpty)
            Text(
              state.$3,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleLarge,
            ),
          if (unknown && !herd.loading) ...[
            const SizedBox(height: TaSpace.md),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
              onPressed: herd.refresh,
              icon: const Icon(Icons.refresh),
              label: const Text('Tentar de novo'),
            ),
          ],
        ],
        for (final a in alerts) ...[a, const SizedBox(height: TaSpace.md)],
      ],
    );
  }
}

class _Alert extends StatelessWidget {
  const _Alert({
    required this.icon,
    required this.color,
    required this.sentence,
    required this.action,
    required this.onTap,
    this.spoken,
  });

  final IconData icon;
  final Color color;
  final String sentence;

  /// Fala diferente do texto: o número do brinco sai dígito a dígito.
  final String? spoken;
  final String action;

  /// Nulo quando a sessão não pode resolver: o aviso fica, o botão não.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Container(
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: TaColors.paper,
        borderRadius: const BorderRadius.all(TaRadius.rLg),
        border: Border.all(color: color, width: 3),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Icon(icon, size: 80, color: color),
          const SizedBox(height: TaSpace.sm),
          Text(sentence, textAlign: TextAlign.center, style: t.titleLarge),
          if (onTap != null) ...[
            const SizedBox(height: TaSpace.md),
            FilledButton.icon(
              style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
              onPressed: onTap,
              icon: const Icon(Icons.arrow_forward),
              label: Text(action),
            ),
          ],
        ],
      ),
    );
  }
}
