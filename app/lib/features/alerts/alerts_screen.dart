import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import '../animal/animal_screen.dart';
import '../animals/animals_screen.dart';
import '../notice/notice_kinds.dart';
import '../notice/notice_talk_screen.dart';
import '../shipment/shipment_screen.dart';
import '../sync/entry_words.dart' show whenWords;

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

/// Alertas: só o que o aparelho já sabe de fato — registro recusado, aviso do
/// campo, carência ativa e embarque esperando recebimento, por gravidade. Nada
/// estimado nem de exemplo (D3, AGENTS §2.5-4).
class AlertsScreen extends StatefulWidget {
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
  State<AlertsScreen> createState() => _AlertsScreenState();
}

class _AlertsScreenState extends State<AlertsScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Services.of(context).herd.refreshNotices();
    });
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) => ListenableBuilder(
        listenable: Listenable.merge([services.herd, services.mail]),
        builder: (context, _) => _build(context, services),
      ),
    );
  }

  _Alert _noticeAlert(FieldNotice notice) {
    final kind = NoticeKind.fromWire(notice.kind);
    final label = kind?.label ?? 'Aviso do campo';
    final tag = notice.visualTagNumber;
    final about = tag != null
        ? 'Brinco $tag'
        : notice.paddockName ??
              (kind?.about == NoticeAbout.animal
                  ? 'Não se sabe qual animal'
                  : null);
    final who = [whenWords(notice.occurredAt), ?notice.reportedBy].join(' · ');
    final note = notice.note?.trim() ?? '';
    return _Alert(
      key: ValueKey('notice-${notice.id}'),
      icon: kind?.icon ?? Icons.campaign,
      color: kind?.urgent ?? false ? TaColors.clay : TaColors.sky,
      sentence: [
        '$label.',
        if (about != null) '$about.',
        if (note.isNotEmpty) '"$note"',
        who,
      ].join('\n'),
      spoken: [
        label,
        if (tag != null) 'Brinco ${tag.split('').join(' ')}' else ?about,
        if (note.isNotEmpty) note,
      ].join('. '),
      action: 'Abrir conversa',
      onTap: () => _talk(notice.id, label, about),
    );
  }

  void _talk(String id, String title, String? about) =>
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) =>
              NoticeTalkScreen(noticeId: id, title: title, about: about),
        ),
      );

  /// O que aconteceu com um aviso que a própria pessoa mandou.
  _Alert _newsAlert(MyNotice mine) {
    final notice = mine.notice;
    final label = NoticeKind.fromWire(notice.kind)?.label ?? 'Aviso do campo';
    final tag = notice.visualTagNumber;
    final about = tag != null ? 'Brinco $tag' : notice.paddockName;
    final (IconData icon, Color color, String head) = mine.resolvedAt != null
        ? (Icons.check_circle, TaColors.sage, 'Resolveram seu aviso')
        : mine.replyBody != null
        ? (Icons.chat, TaColors.sky, 'Responderam seu aviso')
        : (Icons.visibility, TaColors.sky, 'Já viram seu aviso');
    final said = mine.resolvedAt != null
        ? mine.resolutionNote?.trim() ?? ''
        : mine.replyBody?.trim() ?? '';
    final who = mine.resolvedAt != null ? mine.resolvedBy : mine.replyAuthor;
    final when = mine.resolvedAt ?? mine.replyAt ?? mine.seenAt!;
    return _Alert(
      key: ValueKey('mine-${notice.id}'),
      icon: icon,
      color: color,
      sentence: [
        '$head.',
        '$label.${about == null ? '' : ' $about.'}',
        if (said.isNotEmpty) '"$said"',
        [whenWords(when), ?who].join(' · '),
      ].join('\n'),
      spoken: [
        head,
        label,
        if (tag != null) 'Brinco ${tag.split('').join(' ')}' else ?about,
        if (who != null && said.isNotEmpty) '$who disse: $said' else said,
      ].where((part) => part.isNotEmpty).join('. '),
      action: 'Abrir conversa',
      onTap: () => _talk(notice.id, label, about),
    );
  }

  Widget _build(BuildContext context, AppServices services) {
    final herd = services.herd;
    final conflicts = services.outbox.conflictCount;
    final withdrawals = animalsInWithdrawal(herd);
    final awaiting = arrivingShipments(services).length;
    final notices = herd.notices;
    final waitingToSend = services.outbox.entries
        .where(
          (e) =>
              e.kind == EventKind.fieldNotice &&
              e.isPending &&
              e.envelope.propertyId == herd.propertyId,
        )
        .length;
    final now = DateTime.now();
    final news = herd.myNotices.where((n) => n.isNews(now)).toList();
    // Aviso meu com novidade aparece uma vez só, contando a novidade.
    final told = {for (final n in news) n.notice.id};
    Iterable<_Alert> fieldAlerts({required bool urgent}) => [
      for (final notice in notices ?? const <FieldNotice>[])
        if (!told.contains(notice.id) &&
            (NoticeKind.fromWire(notice.kind)?.urgent ?? false) == urgent)
          _noticeAlert(notice),
    ];

    final alerts = <_Alert>[
      if (conflicts > 0)
        _Alert(
          icon: Icons.report_problem_outlined,
          color: TaColors.clay,
          sentence: conflicts == 1
              ? '1 registro não foi aceito.'
              : '$conflicts registros não foram aceitos.',
          action: 'Ver problema',
          onTap: widget.onOpenPending == null
              ? null
              : () {
                  Navigator.of(context).popUntil((route) => route.isFirst);
                  widget.onOpenPending!();
                },
        ),
      for (final item in services.mail.of(services.outbox.identity.actorId))
        if ((item.isReply || item.isPhoto) && item.refused != null)
          _Alert(
            icon: Icons.report_problem_outlined,
            color: TaColors.clay,
            sentence: item.isPhoto
                ? 'Uma foto sua não foi aceita.'
                : 'Uma resposta sua não foi aceita.',
            action: 'Abrir conversa',
            onTap: () => _talk(item.noticeId, 'Aviso do campo', null),
          ),
      ...fieldAlerts(urgent: true),
      for (final mine in news) _newsAlert(mine),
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
          onTap: widget.canOpenShipments
              ? () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => const ShipmentScreen()),
                )
              : null,
        ),
      ...fieldAlerts(urgent: false),
      if (waitingToSend > 0)
        _Alert(
          icon: Icons.schedule,
          color: TaColors.amber,
          sentence: waitingToSend == 1
              ? '1 aviso feito aqui esperando internet.'
              : '$waitingToSend avisos feitos aqui esperando internet.',
          action: '',
          onTap: null,
        ),
    ];

    // Os avisos do campo vêm do servidor: sem eles não se diz "tudo certo".
    final noticeGap = notices == null
        ? (herd.noticesLoading
              ? 'Baixando os avisos do campo.'
              : 'Não deu para ver os avisos do campo.')
        : herd.noticesStale
        ? 'Não deu para atualizar: pode ter aviso novo.'
        : '';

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
        : notices == null
        ? (
            herd.noticesLoading ? Icons.downloading : Icons.cloud_off_outlined,
            herd.noticesLoading ? 'Baixando os avisos' : 'Ainda não sei',
            noticeGap,
          )
        : (
            Icons.check_circle,
            'Tudo certo',
            noticeGap.isEmpty ? 'Nenhum aviso agora.' : noticeGap,
          );

    return GuidedPage(
      title: 'Avisos',
      question: state.$2,
      speech: [
        state.$2,
        if (state.$3.isNotEmpty) state.$3,
        for (final a in alerts) a.spoken ?? a.sentence,
        if (alerts.isNotEmpty && noticeGap.isNotEmpty) noticeGap,
      ].join('. ').replaceAll('..', '.'),
      children: [
        if (alerts.isEmpty) ...[
          Icon(
            state.$1,
            size: 160,
            color: unknown || notices == null
                ? TaColors.inkSoft
                : TaColors.sage,
          ),
          if (state.$3.isNotEmpty)
            Text(
              state.$3,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleLarge,
            ),
          if ((unknown && !herd.loading) ||
              (notices == null && !herd.noticesLoading)) ...[
            const SizedBox(height: TaSpace.md),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
              onPressed: unknown ? herd.refresh : herd.refreshNotices,
              icon: const Icon(Icons.refresh),
              label: const Text('Tentar de novo'),
            ),
          ],
        ],
        for (final a in alerts) ...[a, const SizedBox(height: TaSpace.md)],
        if (alerts.isNotEmpty && noticeGap.isNotEmpty)
          Text(
            noticeGap,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleMedium,
          ),
      ],
    );
  }
}

class _Alert extends StatelessWidget {
  const _Alert({
    super.key,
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
