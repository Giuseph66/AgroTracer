import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';

/// Óbito: a API só aceita de produtor ou veterinário (ERR-ANI-007).
const deathAccess = UiAccess(
  permissions: {'field.operate', 'health.private'},
  roles: {'PROD', 'VETE'},
  legacyRoles: {'PROD', 'VETE'},
);

/// Figura tocada → categoria do Doc 5 §4.8. O que não tem categoria própria vai
/// como UNKNOWN com a palavra em `causeDetail`: nunca se declara doença que
/// ninguém disse.
enum _Cause {
  disease('Doença', TaIcons.sickness, 'DISEASE'),
  snake('Cobra', TaIcons.snake, 'ACCIDENT', 'Picada de cobra'),
  lightning('Raio', Icons.bolt, 'ACCIDENT', 'Raio'),
  birth('Parto', TaIcons.calf, 'UNKNOWN', 'Parto'),
  unknown('Não sei', Icons.question_mark, 'UNKNOWN'),
  other('Outra causa', Icons.more_horiz, 'UNKNOWN', 'Outra causa');

  const _Cause(this.label, this.icon, this.category, [this.detail]);
  final String label;
  final IconData icon;
  final String category;
  final String? detail;
}

class DeathScreen extends StatefulWidget {
  const DeathScreen({super.key, this.animal});
  final Animal? animal;

  @override
  State<DeathScreen> createState() => _DeathScreenState();
}

class _DeathScreenState extends State<DeathScreen> {
  late Animal? animal = widget.animal;
  _Cause? cause;

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final t = Theme.of(context).textTheme;

    final blocked = !deathAccess.allows(services.auth)
        ? 'Só o produtor ou o veterinário registra morte.'
        : widget.animal != null &&
              !(services.herd.byId(widget.animal!.animalId) ?? widget.animal!)
                  .isOnFarm
        ? 'Este animal não está mais na fazenda.'
        : null;
    if (blocked != null) {
      return GuidedPage(
        title: 'Morreu',
        question: 'Não dá para registrar',
        hint: blocked,
        children: const [],
      );
    }

    final chosen = animal;
    final picked = cause;
    return GuidedSteps(
      title: 'Morreu',
      finishLabel: 'Registrar morte',
      finishIcon: TaIcons.skull,
      onFinish: _save,
      steps: [
        // O passo depende só do construtor: a lista não pode mudar de tamanho
        // com o formulário aberto.
        if (widget.animal == null)
          GuidedStep(
            question: 'Qual animal?',
            canAdvance: chosen != null,
            blockedReason: 'Escolha o animal.',
            builder: (_) => chosen == null
                ? AnimalFinder(
                    onFound: (found) => setState(() => animal = found),
                  )
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Center(child: _tag(chosen)),
                      const SizedBox(height: TaSpace.lg),
                      OutlinedButton.icon(
                        key: const ValueKey('death-change-animal'),
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 88),
                        ),
                        onPressed: () => setState(() => animal = null),
                        icon: const Icon(Icons.swap_horiz),
                        label: const Text('Trocar animal'),
                      ),
                    ],
                  ),
          ),
        GuidedStep(
          question: 'Morreu de quê?',
          canAdvance: picked != null,
          blockedReason: 'Toque na figura.',
          builder: (_) => EqualHeightGrid(
            columnsFor: (_) => 2,
            children: [
              for (final item in _Cause.values)
                GuidedPicture(
                  key: ValueKey('death-cause-${item.name}'),
                  icon: item.icon,
                  label: item.label,
                  selected: picked == item,
                  onTap: () => setState(() => cause = item),
                ),
            ],
          ),
        ),
        GuidedStep(
          question: 'Está certo?',
          speech: chosen == null || picked == null
              ? null
              : 'Brinco ${_spell(chosen.visualTagNumber)} morreu. '
                    'Causa: ${picked.label}. Não dá para desfazer.',
          builder: (_) => Container(
            padding: const EdgeInsets.all(TaSpace.lg),
            decoration: BoxDecoration(
              color: TaColors.clayBg,
              borderRadius: const BorderRadius.all(TaRadius.rLg),
              border: Border.all(color: TaColors.clay, width: 4),
            ),
            child: Column(
              children: [
                if (chosen != null) _tag(chosen),
                const SizedBox(height: TaSpace.md),
                Icon(picked?.icon, size: 72, color: TaColors.clay),
                Text(
                  'Morreu: ${picked?.label ?? ''}',
                  textAlign: TextAlign.center,
                  style: t.headlineMedium!.copyWith(color: TaColors.clay),
                ),
                const SizedBox(height: TaSpace.md),
                Text(
                  'Não dá para desfazer.',
                  textAlign: TextAlign.center,
                  style: t.titleLarge!.copyWith(color: TaColors.clay),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  // O número do brinco é desenho: com letra ampliada ele quebraria a placa.
  Widget _tag(Animal animal) => MediaQuery.withNoTextScaling(
    child: EarTag(number: animal.visualTagNumber, size: EarTagSize.large),
  );

  void _save() {
    final services = Services.of(context);
    final target = services.herd.byId(animal?.animalId ?? '') ?? animal;
    final picked = cause;
    if (target == null || picked == null || !target.isOnFarm) return;
    services.outbox.enqueue(
      kind: EventKind.death,
      subjectId: target.animalId,
      animalId: target.animalId,
      subjectLabel: 'Brinco ${target.visualTagNumber}',
      payload: {
        'causeCategory': picked.category,
        if (picked.detail != null) 'causeDetail': picked.detail,
      },
    );
    services.herd.applyLocalDeath(target.animalId);
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message:
              'Morte do brinco ${target.visualTagNumber} registrada. '
              'Sobe sozinha quando tiver internet.',
          picture: _tag(target),
          againLabel: 'Registrar outra',
          againIcon: TaIcons.skull,
          onAgain: () => Navigator.of(doneContext).pushReplacement(
            MaterialPageRoute<void>(builder: (_) => const DeathScreen()),
          ),
        ),
      ),
    );
  }
}

String _spell(String number) => number.split('').join(' ');
