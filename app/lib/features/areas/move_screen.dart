import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:uuid/uuid.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';
import 'area_mapping.dart';

const _fieldRoles = {'OPER', 'PROD', 'TECN'};

/// Quem pode mudar gado de pasto (Doc 7; a API exige o mesmo).
const moveAccess = UiAccess(
  permissions: {'field.operate'},
  roles: _fieldRoles,
  legacyRoles: _fieldRoles,
  creates: 'PADDOCKS',
);

/// Acima disso os brincos viram "e mais N": o número gigante conta o resto.
const _maxTags = 12;

enum _Who { one, many, paddock }

/// Mudar de pasto: para onde, quais animais, conferir.
class MoveScreen extends StatefulWidget {
  const MoveScreen({super.key, this.animal, this.destinationId});

  /// Animal já escolhido (vindo da ficha): pula a pergunta "quais".
  final Animal? animal;

  /// Pasto já tocado pela pessoa (ficha do pasto): vem marcado.
  final String? destinationId;

  @override
  State<MoveScreen> createState() => _MoveScreenState();
}

class _MoveScreenState extends State<MoveScreen> {
  late String? destinationId = widget.destinationId;
  _Who? who;
  String? originId;
  final chosen = <String>[];
  String? warning;
  int picks = 0;

  /// O que foi gravado: a tela ainda se redesenha enquanto sai, e sem isto
  /// recalcularia "0 animais", porque todos já chegaram ao destino.
  List<Animal>? recorded;

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    if (!moveAccess.allows(services.auth)) {
      return _Blocked(
        services.auth.offers('PADDOCKS')
            ? 'Seu acesso não muda animais de pasto.'
            : 'O plano da fazenda não muda animais de pasto.',
      );
    }
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) => _build(context, services),
    );
  }

  Widget _build(BuildContext context, AppServices services) {
    final herd = services.herd;
    final paddocks = herd.paddocks;
    final fixed = widget.animal == null
        ? null
        : herd.byId(widget.animal!.animalId) ?? widget.animal;

    if (fixed != null && !fixed.isOnFarm) {
      return _Blocked(
        'O brinco ${fixed.visualTagNumber} não está na fazenda para mudar.',
      );
    }
    if (paddocks.isEmpty) {
      return const _Blocked(
        'Nenhum pasto neste aparelho. Para criar ou mudar divisa, use o site.',
      );
    }

    final destination = paddocks
        .where((p) => p.id == destinationId)
        .firstOrNull;
    // Recalculado a cada tela: trocar o destino tira quem já está nele.
    final moving =
        recorded ??
        [
          for (final id in fixed != null ? [fixed.animalId] : chosen)
            if (herd.byId(id) case final a?
                when a.isOnFarm && a.paddockId != destination?.id)
              a,
        ];
    final count = moving.length;

    return GuidedSteps(
      title: 'Mudar pasto',
      finishLabel: count == 1 ? 'Mover animal' : 'Mover $count',
      finishIcon: Icons.check,
      onFinish: () => _record(services, destination!, moving),
      steps: [
        GuidedStep(
          question: 'Para qual pasto?',
          canAdvance:
              destination != null &&
              (fixed == null || fixed.paddockId != destination.id),
          blockedReason: 'Toque no pasto.',
          builder: (_) => GuidedList(
            children: [
              for (final p in paddocks)
                PaddockChoice(
                  key: ValueKey('move-to-${p.id}'),
                  paddock: p,
                  services: services,
                  selected: p.id == destinationId,
                  note: fixed != null && fixed.paddockId == p.id
                      ? 'Já está aqui'
                      : null,
                  onTap: () {
                    if (fixed != null && fixed.paddockId == p.id) return;
                    setState(() => destinationId = p.id);
                  },
                ),
            ],
          ),
        ),
        if (fixed == null)
          GuidedStep(
            question: 'Quais animais?',
            canAdvance: count > 0,
            blockedReason: who == null
                ? 'Toque numa figura.'
                : 'Escolha um animal.',
            builder: (_) => _pick(services, destination, moving),
          ),
        GuidedStep(
          question: 'Está certo?',
          speech: destination == null ? null : _speech(destination, moving),
          canAdvance: destination != null && count > 0,
          blockedReason: 'Nenhum animal para mover.',
          builder: (context) {
            final t = Theme.of(context).textTheme;
            return Column(
              children: [
                _Tags(moving),
                const SizedBox(height: TaSpace.sm),
                Icon(Icons.arrow_downward, size: 56, color: TaColors.ink),
                Icon(TaIcons.fence, size: 80, color: TaColors.pastureInk),
                Text(
                  destination?.name ?? '',
                  textAlign: TextAlign.center,
                  style: t.displayMedium,
                ),
                const SizedBox(height: TaSpace.md),
                Text(
                  '$count',
                  key: const ValueKey('move-count'),
                  style: t.displayLarge!.copyWith(fontSize: 72, height: 1),
                ),
                Text(count == 1 ? 'animal' : 'animais', style: t.titleLarge),
              ],
            );
          },
        ),
      ],
    );
  }

  Widget _pick(
    AppServices services,
    Paddock? destination,
    List<Animal> moving,
  ) {
    final mode = who;
    if (mode == null) {
      return EqualHeightGrid(
        columnsFor: (_) => 2,
        children: [
          for (final (value, icon, label) in const [
            (_Who.one, TaIcons.cow, 'Um animal'),
            (_Who.many, TaIcons.tag, 'Vários'),
            (_Who.paddock, TaIcons.fence, 'Todos de um pasto'),
          ])
            GuidedPicture(
              key: ValueKey('move-who-${value.name}'),
              icon: icon,
              label: label,
              selected: false,
              onTap: () => setState(() {
                who = value;
                originId = null;
                warning = null;
                chosen.clear();
              }),
            ),
        ],
      );
    }

    final t = Theme.of(context).textTheme;
    final herd = services.herd;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (mode == _Who.paddock && moving.isNotEmpty) ...[
          Text(
            moving.length == 1
                ? '1 animal escolhido'
                : '${moving.length} animais escolhidos',
            textAlign: TextAlign.center,
            style: t.titleLarge,
          ),
          const SizedBox(height: TaSpace.sm),
        ],
        if (mode == _Who.paddock && warning != null) ...[
          Semantics(
            liveRegion: true,
            child: Text(
              warning!,
              textAlign: TextAlign.center,
              style: t.titleLarge!.copyWith(color: TaColors.clay),
            ),
          ),
          const SizedBox(height: TaSpace.md),
        ],
        if (mode == _Who.paddock) ...[
          Text('De qual pasto?', style: t.titleLarge),
          const SizedBox(height: TaSpace.sm),
          for (final p in herd.paddocks)
            if (p.id != destination?.id) ...[
              PaddockChoice(
                key: ValueKey('move-from-${p.id}'),
                paddock: p,
                services: services,
                selected: p.id == originId,
                onTap: () => setState(() {
                  originId = p.id;
                  chosen
                    ..clear()
                    ..addAll([
                      for (final a in herd.animals)
                        if (a.isOnFarm && a.paddockId == p.id) a.animalId,
                    ]);
                  warning = chosen.isEmpty
                      ? 'Nenhum animal em ${p.name}.'
                      : null;
                }),
              ),
              const SizedBox(height: TaSpace.md),
            ],
        ] else if (mode == _Who.many || moving.isEmpty)
          AnimalFinder(
            key: ValueKey('move-finder-$picks'),
            warning: warning,
            note: moving.isEmpty
                ? null
                : (moving.length == 1
                      ? '1 animal escolhido'
                      : '${moving.length} animais escolhidos'),
            onFound: (a) => _add(a, destination),
          ),
        if (mode != _Who.paddock && moving.isNotEmpty) ...[
          const SizedBox(height: TaSpace.md),
          _Tags(
            moving,
            onRemove: (a) => setState(() => chosen.remove(a.animalId)),
          ),
        ],
        const SizedBox(height: TaSpace.md),
        OutlinedButton.icon(
          key: const ValueKey('move-change-who'),
          onPressed: () => setState(() {
            who = null;
            warning = null;
            chosen.clear();
          }),
          icon: const Icon(Icons.swap_horiz),
          label: const Text('Trocar o jeito'),
        ),
      ],
    );
  }

  void _add(Animal animal, Paddock? destination) => setState(() {
    picks++;
    final tag = animal.visualTagNumber;
    if (animal.paddockId == destination?.id) {
      warning = 'O brinco $tag já está em ${destination?.name}.';
    } else if (chosen.contains(animal.animalId)) {
      warning = 'O brinco $tag já foi escolhido.';
    } else {
      warning = null;
      if (who == _Who.one) chosen.clear();
      chosen.add(animal.animalId);
    }
  });

  String _speech(Paddock destination, List<Animal> moving) {
    final tags = moving
        .take(6)
        .map((a) => 'brinco ${a.visualTagNumber.split('').join(' ')}')
        .join(', ');
    final rest = moving.length > 6 ? ' e mais ${moving.length - 6}' : '';
    final total = moving.length == 1 ? '1 animal' : '${moving.length} animais';
    return 'Mover $total para ${destination.name}: $tags$rest. Está certo?';
  }

  void _record(AppServices services, Paddock destination, List<Animal> moving) {
    if (recorded != null || moving.isEmpty) return;
    recorded = moving;
    // Um evento por animal com o mesmo batchId: é uma passagem de manejo só,
    // e a trilha precisa mostrar isso (Doc 5 §4.4).
    final batchId = const Uuid().v7();
    recordFieldEvents(services, [
      for (final animal in moving) paddockEvent(animal, destination, batchId),
    ]);
    unawaited(services.sync.sync());

    final count = moving.length;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message: count == 1
              ? 'Brinco ${moving.single.visualTagNumber} em '
                    '${destination.name}.'
              : '$count animais em ${destination.name}.',
          picture: _Tags(moving),
          againLabel: 'Mudar outros',
          againIcon: TaIcons.fence,
          onAgain: () => Navigator.of(doneContext).pushReplacement(
            MaterialPageRoute(builder: (_) => const MoveScreen()),
          ),
        ),
      ),
    );
  }
}

/// Pasto como escolha grande: nome, quantos animais e se há atenção.
class PaddockChoice extends StatelessWidget {
  const PaddockChoice({
    super.key,
    required this.paddock,
    required this.services,
    required this.selected,
    required this.onTap,
    this.note,
    this.figure,
  });

  final Paddock paddock;
  final AppServices services;
  final bool selected;
  final VoidCallback onTap;
  final String? note;

  /// No lugar da cerca, quando o pasto já tem o que mostrar.
  final Widget? figure;

  // Cartão próprio, e não GuidedChoice: com letra 1,5 em tela estreita a
  // figura e o marcador lado a lado não deixavam o nome caber.
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final count = animalsIn(services.herd, paddock);
    final alert = paddock.alertCount > 0;
    final detail = [
      ?note,
      count == 1 ? '1 animal' : '$count animais',
      if (alert) '${paddock.alertCount} com atenção',
    ].join(' · ');
    const radius = BorderRadius.all(TaRadius.rLg);
    return Semantics(
      button: true,
      selected: selected,
      label: '${paddock.name}. $detail',
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: selected ? TaColors.amberBg : TaColors.paper,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(
            color: selected ? TaColors.tagYellow : TaColors.edge,
            width: selected ? 4 : 2,
          ),
        ),
        child: InkWell(
          borderRadius: radius,
          onTap: () {
            HapticFeedback.selectionClick();
            onTap();
          },
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 96),
            child: Padding(
              padding: const EdgeInsets.all(TaSpace.md),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      if (figure != null && !selected)
                        figure!
                      else
                        Icon(
                          selected ? Icons.check_circle : TaIcons.fence,
                          size: 48,
                          color: alert ? TaColors.clay : TaColors.pastureInk,
                        ),
                      const SizedBox(width: TaSpace.md),
                      Expanded(child: Text(paddock.name, style: t.titleLarge)),
                    ],
                  ),
                  Row(
                    children: [
                      if (alert) ...[
                        Icon(
                          Icons.timer_outlined,
                          size: 22,
                          color: TaColors.clay,
                        ),
                        const SizedBox(width: TaSpace.xs),
                      ],
                      Expanded(
                        child: Text(
                          detail,
                          style: t.bodyMedium!.copyWith(
                            color: alert ? TaColors.clay : TaColors.inkSoft,
                            fontWeight: alert ? FontWeight.w700 : null,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Brincos pequenos; com [onRemove], tocar no brinco tira da lista.
class _Tags extends StatelessWidget {
  const _Tags(this.animals, {this.onRemove});

  final List<Animal> animals;
  final ValueChanged<Animal>? onRemove;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    // Removendo, a lista precisa alcançar todos.
    final shown = onRemove != null ? animals : animals.take(_maxTags).toList();
    return Wrap(
      alignment: WrapAlignment.center,
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: TaSpace.sm,
      runSpacing: TaSpace.sm,
      children: [
        for (final animal in shown)
          if (onRemove == null)
            _tag(animal)
          else
            Semantics(
              button: true,
              label: 'Tirar brinco ${animal.visualTagNumber}',
              excludeSemantics: true,
              onTap: () => onRemove!(animal),
              child: InkWell(
                key: ValueKey('move-remove-${animal.animalId}'),
                onTap: () => onRemove!(animal),
                child: SizedBox(
                  width: 96,
                  height: 96,
                  child: Stack(
                    children: [
                      Center(child: _tag(animal)),
                      Positioned(
                        top: 0,
                        right: 0,
                        child: Icon(
                          Icons.cancel,
                          size: 32,
                          color: TaColors.clay,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
        if (shown.length < animals.length)
          Text('e mais ${animals.length - shown.length}', style: t.titleLarge),
      ],
    );
  }

  // O brinco é um desenho de tamanho fixo: a letra ampliada vazaria dele.
  Widget _tag(Animal animal) => Builder(
    builder: (context) => MediaQuery.withNoTextScaling(
      child: EarTag(number: animal.visualTagNumber, size: EarTagSize.small),
    ),
  );
}

class _Blocked extends StatelessWidget {
  const _Blocked(this.message);

  final String message;

  @override
  Widget build(BuildContext context) => GuidedPage(
    title: 'Mudar pasto',
    question: message,
    children: [Icon(TaIcons.fence, size: 96, color: TaColors.inkSoft)],
  );
}
