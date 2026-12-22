import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/sync/outbox.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/guided.dart';
import '../../domain/models.dart';
import '../animal/animal_screen.dart';
import 'entry_words.dart';
import 'sync_screen.dart';

/// Pendências no Passo a passo: uma figura, um número e uma frase.
///
/// A situação sai só das contagens. A conexão oscila a cada tentativa
/// automática e faria a tela piscar e a voz repetir.
class GuidedSyncView extends StatefulWidget {
  const GuidedSyncView({super.key});

  @override
  State<GuidedSyncView> createState() => _GuidedSyncViewState();
}

class _GuidedSyncViewState extends State<GuidedSyncView> {
  static const _maxWaiting = 5;

  bool _sending = false;

  /// Retorno do último toque; vale enquanto a lista for a mesma. Contagem
  /// não serve: ela se repete e a frase velha voltaria.
  ({String text, Set<String> shown})? _result;

  static Set<String> _shown(Outbox outbox) => {
    for (final e in outbox.entries)
      if (e.needsAttention || (e.isPending && _isMine(outbox, e))) e.eventId,
  };

  static bool _isMine(Outbox outbox, OutboxEntry e) =>
      e.envelope.actorId == outbox.identity.actorId;

  Future<void> _send() async {
    final services = Services.of(context);
    final outbox = services.outbox;
    final ids = {
      for (final e in outbox.entries)
        if (e.isPending && _isMine(outbox, e)) e.eventId,
    };
    setState(() {
      _sending = true;
      _result = null;
    });

    Iterable<OutboxEntry> sent() =>
        outbox.entries.where((e) => ids.contains(e.eventId));
    await services.sync.sync();
    // Com um envio automático já em curso, sync() volta na hora.
    while (mounted && sent().any((e) => e.state == SyncState.syncing)) {
      await outbox.changes.first;
    }
    if (!mounted) return;

    final refused = sent().where((e) => e.needsAttention).length;
    final left = sent().where((e) => e.isPending).length;
    final text = refused > 0
        ? (refused == 1
              ? 'Um registro não foi aceito.'
              : '$refused registros não foram aceitos.')
        : left == ids.length
        ? 'Não deu para enviar agora. Está guardado no celular.'
        : left > 0
        ? 'Só uma parte foi enviada.'
        : 'Enviado!';
    setState(() {
      _sending = false;
      _result = (text: text, shown: _shown(outbox));
    });
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) => _content(context, services.outbox),
    );
  }

  Widget _content(BuildContext context, Outbox outbox) {
    final suspended = Services.of(context).auth.suspended;
    final t = Theme.of(context).textTheme;
    final attention = outbox.entries.where((e) => e.needsAttention).toList();
    final waiting = outbox.entries
        .where((e) => e.isPending && _isMine(outbox, e))
        .toList();
    final mine = waiting.length;
    final others = outbox.heldForOthersCount;

    final (
      IconData icon,
      Color fg,
      Color bg,
      int? number,
      String title,
      String body,
    ) = attention.isNotEmpty
        ? (
            Icons.priority_high,
            TaColors.clay,
            TaColors.clayBg,
            attention.length,
            attention.length == 1
                ? 'registro precisa de você'
                : 'registros precisam de você',
            '',
          )
        : mine > 0
        ? (
            suspended ? Icons.pause_circle_outline : Icons.cloud_off_outlined,
            TaColors.sky,
            TaColors.skyBg,
            mine,
            suspended
                ? (mine == 1 ? 'registro guardado' : 'registros guardados')
                : mine == 1
                ? 'registro esperando internet'
                : 'registros esperando internet',
            suspended
                ? 'Sobem quando liberarem o acesso. Pode continuar trabalhando.'
                : 'Está guardado no celular. Pode continuar trabalhando.',
          )
        : others > 0
        ? (
            Icons.person_outline,
            TaColors.sky,
            TaColors.skyBg,
            null,
            'Os seus foram enviados',
            '',
          )
        : (
            Icons.check,
            TaColors.sage,
            TaColors.sageBg,
            null,
            'Tudo enviado',
            'Pode desligar o celular.',
          );

    final result = setEquals(_result?.shown, _shown(outbox))
        ? _result!.text
        : null;

    final waitingLine = attention.isNotEmpty && mine > 0
        ? (mine == 1
              ? '1 registro esperando internet'
              : '$mine registros esperando internet')
        : null;

    final speech = [
      ?result,
      '${number == null ? '' : '$number '}$title.',
      if (body.isNotEmpty) body,
      if (attention.isNotEmpty) _spokenRefusal(attention.first),
      if (waitingLine != null) '$waitingLine.',
      if (others > 0) '${heldForOthersText(others)}.',
    ].join(' ');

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
                  Center(
                    child: Container(
                      key: const ValueKey('sync-figure'),
                      width: 160,
                      height: 160,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: bg,
                        border: Border.all(color: fg, width: 6),
                      ),
                      child: Icon(icon, size: 100, color: fg),
                    ),
                  ),
                  const SizedBox(height: TaSpace.md),
                  if (number != null)
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        '$number',
                        style: t.displayLarge!.copyWith(
                          fontSize: 96,
                          height: 1,
                          color: fg,
                        ),
                      ),
                    ),
                  Text(
                    title,
                    textAlign: TextAlign.center,
                    style: t.displayMedium,
                  ),
                  if (body.isNotEmpty) ...[
                    const SizedBox(height: TaSpace.sm),
                    Text(
                      body,
                      textAlign: TextAlign.center,
                      style: t.titleLarge!.copyWith(color: TaColors.inkSoft),
                    ),
                  ],
                  if (waitingLine != null) ...[
                    const SizedBox(height: TaSpace.sm),
                    Text(
                      waitingLine,
                      textAlign: TextAlign.center,
                      style: t.titleLarge,
                    ),
                  ],
                  if (others > 0) ...[
                    const SizedBox(height: TaSpace.sm),
                    Text(
                      heldForOthersText(others),
                      textAlign: TextAlign.center,
                      style: t.titleLarge,
                    ),
                  ],
                  if (result != null) ...[
                    const SizedBox(height: TaSpace.md),
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        result,
                        textAlign: TextAlign.center,
                        style: t.titleLarge!.copyWith(color: TaColors.amber),
                      ),
                    ),
                  ],
                  if (mine > 0) ...[
                    const SizedBox(height: TaSpace.md),
                    FilledButton.icon(
                      key: const ValueKey('sync-send'),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(0, 88),
                      ),
                      onPressed: _sending ? null : _send,
                      icon: const Icon(Icons.refresh),
                      label: Text(_sending ? 'Enviando…' : 'Tentar enviar'),
                    ),
                  ],
                  for (final entry in attention) ...[
                    const SizedBox(height: TaSpace.md),
                    _EntryCard(entry: entry, refused: true),
                  ],
                  for (final entry in waiting.take(_maxWaiting)) ...[
                    const SizedBox(height: TaSpace.md),
                    _EntryCard(entry: entry),
                  ],
                  if (waiting.length > _maxWaiting) ...[
                    const SizedBox(height: TaSpace.md),
                    Text(
                      'e mais ${waiting.length - _maxWaiting}',
                      textAlign: TextAlign.center,
                      style: t.titleLarge,
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  static String _spokenRefusal(OutboxEntry entry) {
    final tag = entryTag(entry);
    final refusal = explainRefusal(entry);
    final subject = tag == null ? '' : ', brinco ${tag.split('').join(' ')}';
    return '${kindWord(entry.kind)}$subject. ${refusal.why} ${refusal.todo}';
  }
}

class _EntryCard extends StatelessWidget {
  const _EntryCard({required this.entry, this.refused = false});

  final OutboxEntry entry;
  final bool refused;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final services = Services.of(context);
    final tag = entryTag(entry);
    final animalId = entry.envelope.animalId;
    final animal = animalId == null ? null : services.herd.byId(animalId);
    final refusal = refused ? explainRefusal(entry) : null;
    final buttonStyle = OutlinedButton.styleFrom(
      minimumSize: const Size(0, 88),
    );

    return Container(
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: refused ? TaColors.clayBg : TaColors.paper,
        borderRadius: const BorderRadius.all(TaRadius.rLg),
        border: Border.all(
          color: refused ? TaColors.clay : TaColors.line,
          width: TaMetrics.cardBorder,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                kindIcon(entry.kind),
                size: 48,
                color: refused ? TaColors.clay : TaColors.ink,
              ),
              const SizedBox(width: TaSpace.md),
              Expanded(child: Text(kindWord(entry.kind), style: t.titleLarge)),
              if (tag != null) ...[
                const SizedBox(width: TaSpace.sm),
                // O número do brinco tem tamanho próprio: ampliado, sai da placa.
                MediaQuery.withNoTextScaling(
                  child: SizedBox(
                    width: 80,
                    child: FittedBox(child: EarTag(number: tag)),
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: TaSpace.sm),
          Text(whenWords(entry.recordedAt), style: t.bodyLarge),
          const SizedBox(height: TaSpace.sm),
          Align(
            alignment: Alignment.centerLeft,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: SyncBadge(entry.state),
            ),
          ),
          if (refusal != null) ...[
            const SizedBox(height: TaSpace.md),
            Text(refusal.why, style: t.titleLarge),
            const SizedBox(height: TaSpace.xs),
            Text(refusal.todo, style: t.bodyLarge),
            if (animal != null) ...[
              const SizedBox(height: TaSpace.md),
              FilledButton.icon(
                style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute(
                    builder: (_) => AnimalScreen(animal: animal),
                  ),
                ),
                icon: Icon(kindIcon(EventKind.registerAnimal)),
                label: const Text('Ver animal'),
              ),
            ],
            const SizedBox(height: TaSpace.sm),
            OutlinedButton.icon(
              style: buttonStyle,
              onPressed: () => _confirmDiscard(context),
              icon: const Icon(Icons.delete_outline),
              label: const Text('Tirar da lista'),
            ),
            const SizedBox(height: TaSpace.sm),
            TextButton(
              style: TextButton.styleFrom(minimumSize: const Size(0, 88)),
              onPressed: () => openEntryDetails(context, entry),
              child: const Text('Detalhes técnicos'),
            ),
          ],
        ],
      ),
    );
  }

  /// Sem "enviar de novo": a API guarda o veredicto por eventId (R23) e
  /// responderia a mesma recusa.
  Future<void> _confirmDiscard(BuildContext context) async {
    final outbox = Services.of(context).outbox;
    final discard = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (sheet) {
        final t = Theme.of(sheet).textTheme;
        return SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(TaSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Tirar da lista?', style: t.headlineMedium),
                const SizedBox(height: TaSpace.sm),
                Text(
                  'O que foi anotado se perde. Se ainda for preciso, '
                  'registre de novo.',
                  style: t.bodyLarge,
                ),
                const SizedBox(height: TaSpace.lg),
                FilledButton(
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
                  onPressed: () => Navigator.of(sheet).pop(false),
                  child: const Text('Deixar na lista'),
                ),
                const SizedBox(height: TaSpace.sm),
                OutlinedButton(
                  key: const ValueKey('sync-discard-confirm'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 88),
                    foregroundColor: TaColors.clay,
                    side: BorderSide(color: TaColors.clay, width: 3),
                  ),
                  onPressed: () => Navigator.of(sheet).pop(true),
                  child: const Text('Tirar da lista'),
                ),
              ],
            ),
          ),
        );
      },
    );
    if (discard == true) outbox.discard(entry.eventId);
  }
}
