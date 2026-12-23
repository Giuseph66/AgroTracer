import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import 'task_board.dart';

/// "Tarefas de hoje": uma por vez, com figura e um botão grande. Aparecem todas
/// as abertas, as atrasadas primeiro. Funciona sem internet.
class TasksScreen extends StatefulWidget {
  const TasksScreen({super.key});

  @override
  State<TasksScreen> createState() => _TasksScreenState();
}

class _TasksScreenState extends State<TasksScreen> {
  bool _started = false;
  bool _marking = false;

  /// Tarefa que espera a confirmação: marcar não tem volta, e luva esbarra.
  String? _asking;
  int _index = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    final services = Services.of(context);
    // Fora do desenho: a carga avisa quem escuta na mesma hora.
    scheduleMicrotask(services.tasks.load);
  }

  Future<void> _done(TeamTask task) async {
    if (_marking) return;
    setState(() => _marking = true);
    final services = Services.of(context);
    final navigator = Navigator.of(context);
    await services.tasks.markDone(task);
    unawaited(services.sync.sync());
    if (!mounted) return;
    navigator.pushReplacement(
      MaterialPageRoute<void>(
        builder: (done) => GuidedDoneScreen(
          title: 'Tarefa feita',
          message: '${task.title}. Sobe sozinho quando tiver internet.',
          againLabel: 'Ver as tarefas',
          againIcon: Icons.checklist,
          onAgain: () => Navigator.of(done).pushReplacement(
            MaterialPageRoute<void>(builder: (_) => const TasksScreen()),
          ),
        ),
      ),
    );
  }

  /// "Para hoje", "Atrasada" ou o dia.
  static String _when(TeamTask task, DateTime now) {
    final day = '${task.dueOn.substring(8)}/${task.dueOn.substring(5, 7)}';
    if (task.lateOn(now)) return 'Atrasada, era para $day';
    return task.todayOn(now) ? 'Para hoje' : 'Até $day';
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final board = services.tasks;
    return ListenableBuilder(
      listenable: board,
      builder: (context, _) {
        final t = Theme.of(context).textTheme;
        if (!tasksAccess.allows(services.auth)) {
          return const GuidedPage(
            title: 'Tarefas',
            question: 'Não há tarefas para você',
            hint: 'Sua conta não tem liberação para isso.',
            children: [],
          );
        }
        final open = board.open;
        final now = DateTime.now();
        final index = open == null || open.isEmpty ? 0 : _index % open.length;
        final task = open == null || open.isEmpty ? null : open[index];
        final note = open == null
            ? (board.loading
                  ? 'Procurando as tarefas.'
                  : 'Sem internet e sem lista guardada neste celular.')
            : open.isEmpty
            ? 'Nenhuma tarefa agora.'
            : null;
        return GuidedPage(
          title: 'Tarefas',
          question: 'Tarefas de hoje',
          speech: [
            'Tarefas de hoje',
            ?note,
            if (task != null) ...[
              task.title,
              if (task.tag case final tag?) 'Brinco ${tag.split('').join(' ')}',
              ?task.paddock,
              _when(task, now),
              if (_asking == task.id) 'Já fez esta tarefa?',
            ],
          ].join('. '),
          children: [
            for (final item in board.refused)
              Padding(
                padding: const EdgeInsets.only(bottom: TaSpace.md),
                child: TaCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        'Não deu para marcar: ${item.label ?? 'tarefa'}',
                        style: t.titleLarge!.copyWith(color: TaColors.clay),
                      ),
                      Text(
                        item.refused == 409
                            ? 'Ela foi cancelada.'
                            : 'Ela não está mais com você. Fale com o responsável.',
                        style: t.titleMedium,
                      ),
                      const SizedBox(height: TaSpace.sm),
                      OutlinedButton(
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 64),
                        ),
                        onPressed: () => board.dismiss(item),
                        child: const Text('Apagar este aviso'),
                      ),
                    ],
                  ),
                ),
              ),
            if (board.stale && open != null) ...[
              Text(
                'Sem internet. Esta é a última lista guardada.',
                style: t.titleMedium,
              ),
              const SizedBox(height: TaSpace.md),
            ],
            if (note != null) Text(note, style: t.titleLarge),
            if ((board.stale || open == null) && !board.loading) ...[
              const SizedBox(height: TaSpace.md),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 72)),
                onPressed: board.load,
                icon: const Icon(Icons.refresh),
                label: const Text('Procurar de novo'),
              ),
            ],
            if (task != null) ...[
              if (open!.length > 1)
                Text(
                  'Tarefa ${index + 1} de ${open.length}',
                  style: t.titleMedium!.copyWith(color: TaColors.inkSoft),
                ),
              const SizedBox(height: TaSpace.sm),
              TaCard(
                child: Column(
                  children: [
                    // A figura diz do que se trata; nunca adivinhada pelo texto.
                    Icon(
                      task.animal
                          ? TaIcons.cow
                          : task.paddock != null
                          ? TaIcons.fence
                          : Icons.checklist,
                      size: 96,
                      color: TaColors.ink,
                    ),
                    const SizedBox(height: TaSpace.sm),
                    Text(
                      task.title,
                      textAlign: TextAlign.center,
                      style: t.headlineMedium,
                    ),
                    if (task.tag case final tag?)
                      Text('Brinco $tag', style: t.titleLarge),
                    if (task.paddock case final paddock?)
                      Text(
                        paddock,
                        textAlign: TextAlign.center,
                        style: t.titleLarge,
                      ),
                    const SizedBox(height: TaSpace.sm),
                    Text(
                      _when(task, now),
                      textAlign: TextAlign.center,
                      style: t.titleMedium!.copyWith(
                        color: task.lateOn(now)
                            ? TaColors.clay
                            : TaColors.inkSoft,
                      ),
                    ),
                    if (task.assigned)
                      Text('Pedida a você', style: t.titleMedium),
                  ],
                ),
              ),
              const SizedBox(height: TaSpace.md),
              if (_asking == task.id) ...[
                Text(
                  'Já fez esta tarefa?',
                  textAlign: TextAlign.center,
                  style: t.titleLarge,
                ),
                const SizedBox(height: TaSpace.sm),
                // Lado a lado: empilhados, o "Sim" saía da tela.
                Row(
                  children: [
                    Expanded(
                      child: GuidedFootButton(
                        key: const ValueKey('task-not-yet'),
                        onPressed: _marking
                            ? null
                            : () => setState(() => _asking = null),
                        icon: Icons.close,
                        label: 'Ainda não',
                      ),
                    ),
                    const SizedBox(width: TaSpace.md),
                    Expanded(
                      child: GuidedFootButton(
                        key: const ValueKey('task-confirm'),
                        primary: true,
                        onPressed: _marking ? null : () => _done(task),
                        icon: Icons.check,
                        label: 'Sim, já fiz',
                      ),
                    ),
                  ],
                ),
              ] else
                FilledButton.icon(
                  key: const ValueKey('task-done'),
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 96)),
                  onPressed: () => setState(() => _asking = task.id),
                  icon: const Icon(Icons.check, size: 32),
                  label: const Text(
                    'Marcar como feito',
                    textAlign: TextAlign.center,
                  ),
                ),
              if (open.length > 1 && _asking != task.id) ...[
                const SizedBox(height: TaSpace.md),
                OutlinedButton.icon(
                  key: const ValueKey('task-next'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 72),
                  ),
                  onPressed: () => setState(() => _index = index + 1),
                  icon: const Icon(Icons.arrow_forward),
                  label: const Text('Ver a próxima'),
                ),
              ],
            ],
          ],
        );
      },
    );
  }
}
