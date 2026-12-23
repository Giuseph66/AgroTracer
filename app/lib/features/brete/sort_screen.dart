import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show HapticFeedback;
import 'package:uuid/uuid.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/brete_alerts.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';
import '../areas/move_screen.dart';
import '../vaccination/vaccination_screen.dart' show dateInWords, spokenTag;
import '../weighing/weighing_screen.dart' show formatKg;

/// Acima disso os brincos viram "e mais N".
const _maxTags = 60;

enum SortBy {
  weight('Peso', TaIcons.weightKg),
  sex('Sexo', TaIcons.female),
  lot('Lote', TaIcons.barn);

  const SortBy(this.label, this.icon);
  final String label;
  final IconData icon;
}

enum SortSide {
  left('ESQUERDA', 'esquerda', Icons.arrow_back),
  right('DIREITA', 'direita', Icons.arrow_forward);

  const SortSide(this.word, this.spoken, this.arrow);
  final String word;
  final String spoken;
  final IconData arrow;
}

/// A regra da apartação desta passada.
class SortRule {
  const SortRule(this.by, {this.kg = 0, this.lot = ''});

  final SortBy by;
  final double kg;
  final String lot;

  static bool hasLot(Animal a) => a.lot.isNotEmpty && a.lot != 'Sem lote';

  /// Nulo quando o aparelho não sabe o peso ou o lote: nunca um lado padrão.
  SortSide? sideOf(Animal a) => switch (by) {
    SortBy.weight =>
      a.lastWeightKg <= 0
          ? null
          : (a.lastWeightKg >= kg ? SortSide.right : SortSide.left),
    SortBy.sex => switch (a.sex) {
      'F' => SortSide.left,
      'M' => SortSide.right,
      _ => null,
    },
    SortBy.lot =>
      !hasLot(a) ? null : (a.lot == lot ? SortSide.right : SortSide.left),
  };

  /// Quem vai para cada lado, em palavras.
  String meaning(SortSide side) => switch (by) {
    SortBy.weight =>
      side == SortSide.right
          ? '${formatKg(kg)} kg ou mais'
          : 'Menos de ${formatKg(kg)} kg',
    SortBy.sex => side == SortSide.right ? 'Machos' : 'Fêmeas',
    SortBy.lot => side == SortSide.right ? 'Lote $lot' : 'Outros lotes',
  };

  String get unknown => switch (by) {
    SortBy.weight => 'Sem peso anotado',
    SortBy.sex => 'Sem sexo anotado',
    SortBy.lot => 'Sem lote anotado',
  };
}

/// Apartar no brete: escolhe a regra uma vez, lê o animal, vê a seta. A seta é
/// só ajuda visual; nada é gravado até a pessoa mandar mudar de pasto.
class SortScreen extends StatefulWidget {
  const SortScreen({super.key});

  @override
  State<SortScreen> createState() => _SortScreenState();
}

class _SortScreenState extends State<SortScreen> {
  SortBy? _by;
  String _kg = '';
  String? _lot;
  SortRule? _rule;
  bool _finished = false;
  int _round = 0;

  /// Para onde foi cada animal; passar de novo só atualiza.
  final _sorted = <String, SortSide?>{};

  int _count(SortSide? side) => _sorted.values.where((s) => s == side).length;

  @override
  Widget build(BuildContext context) {
    final rule = _rule;
    if (rule == null) return _setup();
    return PopScope(
      canPop: !_finished && _sorted.isEmpty,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        // Do resumo volta para a fila; da fila com gente passada, ao resumo.
        setState(() => _finished = !_finished);
      },
      child: Builder(
        builder: (context) =>
            _finished ? _summary(context, rule) : _queue(context, rule),
      ),
    );
  }

  Widget _setup() {
    final herd = Services.of(context).herd;
    final lots = {
      for (final a in herd.animals)
        if (a.isOnFarm && SortRule.hasLot(a)) a.lot,
    }.toList()..sort();
    final kg = parsePadNumber(_kg) ?? 0;
    return GuidedSteps(
      title: 'Apartar',
      finishLabel: 'Começar a apartar',
      finishIcon: Icons.play_arrow,
      onFinish: () =>
          setState(() => _rule = SortRule(_by!, kg: kg, lot: _lot ?? '')),
      steps: [
        GuidedStep(
          question: 'Separar por quê?',
          canAdvance: _by != null,
          blockedReason: 'Toque numa figura.',
          builder: (context) => EqualHeightGrid(
            columnsFor: (width) => GuidedBigButton.columnsFor(context, width),
            children: [
              for (final by in SortBy.values)
                GuidedPicture(
                  key: ValueKey('sort-by-${by.name}'),
                  icon: by.icon,
                  label: by.label,
                  selected: _by == by,
                  onTap: () => setState(() => _by = by),
                ),
            ],
          ),
        ),
        if (_by == SortBy.weight)
          GuidedStep(
            question: 'A partir de quantos quilos?',
            speech:
                'A partir de quantos quilos? Desse peso para cima vai para '
                'a direita.',
            canAdvance: kg > 0,
            blockedReason: 'Digite o peso.',
            builder: (_) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                NumberDisplay(value: _kg, unit: 'kg'),
                const SizedBox(height: TaSpace.sm),
                NumberPad(
                  value: _kg,
                  compact: true,
                  onChanged: (value) => setState(() => _kg = value),
                ),
              ],
            ),
          ),
        if (_by == SortBy.lot)
          GuidedStep(
            question: 'Qual lote vai para a direita?',
            canAdvance: lots.contains(_lot),
            blockedReason: lots.isEmpty
                ? 'Nenhum animal tem lote.'
                : 'Toque no lote.',
            builder: (_) => lots.isEmpty
                ? const TaCard(
                    child: Text('Nenhum animal tem lote neste aparelho.'),
                  )
                : GuidedList(
                    children: [
                      for (final lot in lots)
                        GuidedChoice(
                          key: ValueKey('sort-lot-$lot'),
                          label: lot,
                          selected: _lot == lot,
                          onTap: () => setState(() => _lot = lot),
                        ),
                    ],
                  ),
          ),
      ],
    );
  }

  Widget _sides(SortRule rule) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      for (final side in SortSide.values)
        Expanded(
          child: Column(
            key: ValueKey('sort-side-${side.name}'),
            children: [
              Icon(side.arrow, size: 48, color: TaColors.pastureInk),
              Text(
                '${_count(side)}',
                style: Theme.of(context).textTheme.displayMedium,
              ),
              Text(
                rule.meaning(side),
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleMedium,
              ),
            ],
          ),
        ),
    ],
  );

  Widget _queue(BuildContext context, SortRule rule) => GuidedPage(
    title: 'Apartar',
    question: 'Qual animal?',
    speech:
        'Qual animal? Direita: ${rule.meaning(SortSide.right)}. '
        'Esquerda: ${rule.meaning(SortSide.left)}.',
    footer: FilledButton.icon(
      key: const ValueKey('sort-finish'),
      style: FilledButton.styleFrom(minimumSize: const Size(0, 64)),
      onPressed: _sorted.isEmpty
          ? null
          : () => setState(() => _finished = true),
      icon: const Icon(Icons.check),
      label: const Text('Terminar'),
    ),
    children: [
      AnimalFinder(
        key: ValueKey('sort-finder-$_round'),
        onFound: (animal) => _show(rule, animal),
      ),
      const SizedBox(height: TaSpace.md),
      _sides(rule),
    ],
  );

  Future<void> _show(SortRule rule, Animal animal) async {
    if (!(ModalRoute.of(context)?.isCurrent ?? true)) return;
    final side = rule.sideOf(animal);
    HapticFeedback.mediumImpact();
    setState(() => _sorted[animal.animalId] = side);
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => _Arrow(rule, animal, side)));
    if (mounted) setState(() => _round++);
  }

  Widget _summary(BuildContext context, SortRule rule) {
    final services = Services.of(context);
    final canMove =
        moveAccess.allows(services.auth) && services.herd.paddocks.isNotEmpty;
    final unknown = _count(null);
    return GuidedPage(
      title: 'Apartar',
      question: 'Separados',
      speech: [
        for (final side in SortSide.values)
          '${rule.meaning(side)}: ${_count(side)}',
        if (unknown > 0) '${rule.unknown}: $unknown',
      ].join('. '),
      onBack: () => setState(() => _finished = false),
      footer: FilledButton.icon(
        key: const ValueKey('sort-done'),
        style: FilledButton.styleFrom(minimumSize: const Size(0, 64)),
        // `pop` direto: o PopScope só segura o voltar do aparelho.
        onPressed: () => Navigator.of(context).pop(),
        icon: const Icon(Icons.check),
        label: const Text('Fechar'),
      ),
      children: [
        _sides(rule),
        if (unknown > 0) ...[
          const SizedBox(height: TaSpace.md),
          Text(
            '${rule.unknown}: $unknown',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleLarge,
          ),
        ],
        const SizedBox(height: TaSpace.lg),
        if (canMove)
          for (final side in SortSide.values)
            if (_count(side) > 0) ...[
              OutlinedButton.icon(
                key: ValueKey('sort-move-${side.name}'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 72)),
                onPressed: () => _move(side),
                icon: const Icon(TaIcons.fence),
                label: Text(
                  'Mudar de pasto os da ${side.spoken}',
                  textAlign: TextAlign.center,
                ),
              ),
              const SizedBox(height: TaSpace.md),
            ],
        Text(
          canMove
              ? 'A separação não fica gravada. Só a mudança de pasto, se você '
                    'confirmar.'
              : 'A separação não fica gravada.',
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodyLarge,
        ),
      ],
    );
  }

  Future<void> _move(SortSide side) async {
    final herd = Services.of(context).herd;
    final animals = [
      for (final entry in _sorted.entries)
        if (entry.value == side)
          if (herd.byId(entry.key) case final a? when a.isOnFarm) a,
    ];
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => _MoveSide(side, animals)));
    if (mounted) setState(() {});
  }
}

/// A seta grande: para onde este animal vai.
class _Arrow extends StatelessWidget {
  const _Arrow(this.rule, this.animal, this.side);

  final SortRule rule;
  final Animal animal;
  final SortSide? side;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final held = animal.inWithdrawal;
    final spoken = [
      'Brinco ${spokenTag(animal.visualTagNumber)}',
      side == null
          ? '${rule.unknown}. Não sei o lado'
          : 'Vai para a ${side!.spoken}',
      if (held)
        'Em carência até '
            '${dateInWords(animal.withdrawalUntil!.toLocal())}',
    ].join('. ');
    return AutoSpeak(
      text: spoken,
      child: Scaffold(
        backgroundColor: held ? TaColors.clayBg : null,
        appBar: guidedAppBar(context, title: 'Apartar', speech: spoken),
        body: SafeArea(
          top: false,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.all(TaSpace.md),
                  children: [
                    GuidedWidth(
                      child: Column(
                        children: [
                          // Compacto: a seta tem de aparecer sem rolar.
                          if (held) WithdrawalAlert(animal),
                          Icon(
                            side?.arrow ?? Icons.question_mark,
                            size: 168,
                            color: side == null
                                ? TaColors.inkSoft
                                : TaColors.pastureInk,
                          ),
                          FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              side?.word ?? 'NÃO SEI',
                              key: const ValueKey('sort-word'),
                              style: t.displayLarge,
                            ),
                          ),
                          Text(
                            side == null ? rule.unknown : rule.meaning(side!),
                            textAlign: TextAlign.center,
                            style: t.headlineSmall,
                          ),
                          // Pode ser antigo: quem aparta precisa ver qual foi.
                          if (rule.by == SortBy.weight && side != null)
                            Text(
                              'Último peso: ${formatKg(animal.lastWeightKg)} kg',
                              textAlign: TextAlign.center,
                              style: t.titleMedium,
                            ),
                          const SizedBox(height: TaSpace.md),
                          EarTag(
                            number: animal.visualTagNumber,
                            size: EarTagSize.large,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              GuidedFooter(
                child: FilledButton.icon(
                  key: const ValueKey('sort-next'),
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
                  onPressed: () => Navigator.of(context).pop(),
                  icon: const Icon(Icons.arrow_forward),
                  label: const Text('Próximo animal'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Grava a mudança de pasto de um lado, depois de a pessoa conferir.
class _MoveSide extends StatefulWidget {
  const _MoveSide(this.side, this.animals);

  final SortSide side;
  final List<Animal> animals;

  @override
  State<_MoveSide> createState() => _MoveSideState();
}

class _MoveSideState extends State<_MoveSide> {
  Paddock? _paddock;
  bool _saved = false;

  /// Quem já está no pasto escolhido não muda.
  List<Animal> get _moving => [
    for (final a in widget.animals)
      if (a.paddockId != _paddock?.id) a,
  ];

  String get _count =>
      _moving.length == 1 ? '1 animal' : '${_moving.length} animais';

  void _save() {
    final paddock = _paddock;
    if (_saved || paddock == null || _moving.isEmpty) return;
    _saved = true;
    final services = Services.of(context);
    final moving = _moving;
    final batch = const Uuid().v7();
    final count = _count;
    recordFieldEvents(services, [
      for (final a in moving) paddockEvent(a, paddock, batch),
    ]);
    HapticFeedback.mediumImpact();
    unawaited(services.sync.sync());
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message: '$count para ${paddock.name}.',
          picture: const Icon(TaIcons.fence, size: 96),
          againLabel: 'Voltar',
          againIcon: Icons.arrow_back,
          onAgain: () => Navigator.of(doneContext).pop(),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return GuidedSteps(
      title: 'Apartar',
      finishLabel: 'Mudar de pasto',
      finishIcon: Icons.check,
      onFinish: _save,
      steps: [
        GuidedStep(
          question: 'Para qual pasto?',
          canAdvance: _paddock != null && _moving.isNotEmpty,
          blockedReason: _paddock == null
              ? 'Toque no pasto.'
              : 'Todos já estão nesse pasto.',
          builder: (_) => GuidedList(
            children: [
              for (final paddock in services.herd.paddocks)
                PaddockChoice(
                  key: ValueKey('sort-paddock-${paddock.id}'),
                  paddock: paddock,
                  services: services,
                  selected: _paddock?.id == paddock.id,
                  onTap: () => setState(() => _paddock = paddock),
                ),
            ],
          ),
        ),
        GuidedStep(
          question: 'Está certo?',
          speech: '$_count para ${_paddock?.name ?? ''}',
          builder: (context) => TaCard(
            child: Column(
              spacing: TaSpace.md,
              children: [
                Text(
                  '$_count para ${_paddock?.name ?? ''}',
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.headlineMedium,
                ),
                // Quem foi lido por engano tem de aparecer antes de gravar.
                Wrap(
                  alignment: WrapAlignment.center,
                  spacing: TaSpace.sm,
                  runSpacing: TaSpace.sm,
                  children: [
                    for (final a in _moving.take(_maxTags))
                      MediaQuery.withNoTextScaling(
                        child: EarTag(
                          number: a.visualTagNumber,
                          size: EarTagSize.small,
                        ),
                      ),
                  ],
                ),
                if (_moving.length > _maxTags)
                  Text(
                    'e mais ${_moving.length - _maxTags}',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
