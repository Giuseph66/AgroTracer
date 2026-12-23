import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/sync/outbox.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';

/// O que entra na conta do dia: os registros contados, o verbo e a palavra.
/// [byAnimal] conta animais, e não registros repetidos do mesmo.
const _lines =
    <
      ({
        Set<EventKind> kinds,
        String verb,
        String one,
        String many,
        IconData icon,
        bool byAnimal,
      })
    >[
      (
        kinds: {EventKind.weighing},
        verb: 'pesou',
        one: 'animal',
        many: 'animais',
        icon: TaIcons.scale,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.vaccination},
        verb: 'vacinou',
        one: 'animal',
        many: 'animais',
        icon: TaIcons.needle,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.paddockChange},
        verb: 'mudou de pasto',
        one: 'animal',
        many: 'animais',
        icon: TaIcons.fence,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.calving, EventKind.registerAnimal},
        verb: 'registrou',
        one: 'animal novo',
        many: 'animais novos',
        icon: TaIcons.calf,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.paddockCount},
        verb: 'contou',
        one: 'pasto',
        many: 'pastos',
        icon: TaIcons.cow,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.paddockRound},
        verb: 'fez a ronda em',
        one: 'pasto',
        many: 'pastos',
        icon: TaIcons.fence,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.troughReading},
        verb: 'leu',
        one: 'cocho',
        many: 'cochos',
        icon: TaIcons.trough,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.weaning},
        verb: 'desmamou',
        one: 'animal',
        many: 'animais',
        icon: TaIcons.calf,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.heatObserved},
        verb: 'viu no cio',
        one: 'vaca',
        many: 'vacas',
        icon: Icons.local_fire_department_outlined,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.supplyPlaced},
        verb: 'abasteceu',
        one: 'cocho',
        many: 'cochos',
        icon: TaIcons.trough,
        byAnimal: true,
      ),
      (
        kinds: {EventKind.fieldNotice},
        verb: 'mandou',
        one: 'aviso',
        many: 'avisos',
        icon: Icons.campaign,
        byAnimal: false,
      ),
    ];

/// "Meu dia": o que esta pessoa anotou hoje neste celular. Sai da própria fila,
/// sem internet.
class MyDayScreen extends StatelessWidget {
  const MyDayScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) {
        final now = DateTime.now();
        final mine = <OutboxEntry>[
          for (final e in services.outbox.entries)
            if (e.envelope.actorId == services.outbox.identity.actorId &&
                DateUtils.isSameDay(e.recordedAt, now))
              e,
        ];
        final done = [
          for (final e in mine)
            if (!e.needsAttention) e,
        ];
        final refused = mine.length - done.length;
        final rows = <(IconData, String)>[];
        for (final line in _lines) {
          final found = done.where((e) => line.kinds.contains(e.kind));
          final n = line.byAnimal
              ? {for (final e in found) e.envelope.subjectId}.length
              : found.length;
          if (n == 0) continue;
          rows.add((
            line.icon,
            'Você ${line.verb} $n ${n == 1 ? line.one : line.many}',
          ));
        }
        final problem = refused == 0
            ? null
            : refused == 1
            ? '1 registro de hoje não foi aceito.'
            : '$refused registros de hoje não foram aceitos.';
        final empty = 'Você ainda não anotou nada hoje neste celular.';
        return GuidedPage(
          title: 'Meu dia',
          question: rows.isEmpty ? 'Nada ainda' : 'Hoje',
          hint: rows.isEmpty ? empty : null,
          speech: [
            if (rows.isEmpty) empty else for (final row in rows) row.$2,
            ?problem,
          ].join('. '),
          children: [
            for (final (icon, text) in rows)
              Padding(
                padding: const EdgeInsets.only(bottom: TaSpace.md),
                child: Row(
                  children: [
                    Icon(icon, size: 48, color: TaColors.ink),
                    const SizedBox(width: TaSpace.md),
                    Expanded(
                      child: Text(
                        text,
                        style: Theme.of(context).textTheme.headlineMedium,
                      ),
                    ),
                  ],
                ),
              ),
            if (problem != null)
              Text(problem, style: Theme.of(context).textTheme.titleLarge),
          ],
        );
      },
    );
  }
}
