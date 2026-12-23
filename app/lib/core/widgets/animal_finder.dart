import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../data/field_events.dart' show groupOfficial, officialNumberOf;
import '../../domain/models.dart';
import '../hardware/rfid_hardware_capture.dart';
import '../services.dart';
import '../theme/tokens.dart';
import 'adaptive.dart';
import 'ear_tag.dart';
import 'guided.dart';
import 'number_pad.dart';
import 'ta_icons.dart';

/// "Qual animal?": lê o brinco com o leitor OU digita o número. É o começo de
/// pesar, ler, mover e trocar brinco, sempre do mesmo jeito.
///
/// Só devolve animal que existe no aparelho. Leitura de brinco sem cadastro vai
/// para [onUnknownRfid]; nada é sorteado nem inventado.
class AnimalFinder extends StatefulWidget {
  const AnimalFinder({
    super.key,
    required this.onFound,
    this.onUnknownRfid,
    this.where,
    this.whyNot,
    this.note,
    this.warning,
    this.skipKey,
    this.skipLabel,
    this.skipped = false,
    this.onSkip,
  });

  final ValueChanged<Animal> onFound;

  /// Leitor bipou um chip sem cadastro.
  final ValueChanged<String>? onUnknownRfid;

  /// Restringe quem pode ser escolhido (ex.: só fêmeas). O padrão é todo
  /// animal que está na fazenda.
  final bool Function(Animal animal)? where;

  /// Motivo da recusa por [where], dito no lugar do genérico.
  final String? Function(Animal animal)? whyNot;

  /// O que já foi escolhido ("3 animais"): aparece onde a pessoa acabou de
  /// tocar, sem empurrar o teclado.
  final String? note;

  /// Recusa do último animal tocado, dita por quem usa a peça.
  final String? warning;

  /// Saída para quem não sabe o número ("Não sei"), ao lado do visor.
  final Key? skipKey;
  final String? skipLabel;
  final bool skipped;
  final VoidCallback? onSkip;

  @override
  State<AnimalFinder> createState() => _AnimalFinderState();
}

class _AnimalFinderState extends State<AnimalFinder>
    with RfidHardwareCapture<AnimalFinder> {
  static const _maxResults = 6;

  /// Com tantos algarismos, também vale o fim do número oficial.
  static const _officialDigits = 6;

  /// Altura de um [AnimalRow] apertado, com letra comum.
  static const _slotHeight = 88.0;

  String _typed = '';
  late String? _warning = widget.warning;

  @override
  void initState() {
    super.initState();
    requestRfidFocus();
  }

  @override
  void dispose() {
    disposeRfidCapture();
    super.dispose();
  }

  @override
  bool get rfidCapturePaused => !(ModalRoute.of(context)?.isCurrent ?? true);

  @override
  void onRfidScan(String code) {
    final herd = Services.of(context).herd;
    final found =
        herd.byRfid(code) ??
        // Teclado físico também cai aqui: número curto é o do brinco.
        (code.length <= 6 ? _sameTag(herd.byTag(code)) : null);
    // Fim do número oficial pelo teclado físico: mesma escolha do teclado da tela.
    final official = _officialEndingIn(code).where(_allowed).toList();
    if (official.isNotEmpty &&
        (found == null || official.any((a) => a.animalId != found.animalId))) {
      HapticFeedback.selectionClick();
      setState(() {
        _typed = code;
        _warning = null;
      });
      return;
    }
    if (found != null && _allowed(found)) {
      HapticFeedback.heavyImpact();
      widget.onFound(found);
      return;
    }
    HapticFeedback.vibrate();
    if (found == null && widget.onUnknownRfid != null) {
      widget.onUnknownRfid!(code);
      return;
    }
    setState(
      () => _warning = found == null
          ? 'Este brinco não está na sua lista: $code'
          : _whyNot(found),
    );
  }

  /// O animal existe, mas não dá para escolher: diz o motivo em vez de fingir
  /// que o número não existe.
  String _whyNot(Animal animal) {
    final tag = 'Brinco ${animal.visualTagNumber}';
    return switch (animal.status) {
      LifecycleStatus.inTransit => '$tag está viajando.',
      LifecycleStatus.dead => '$tag morreu.',
      LifecycleStatus.slaughtered => '$tag foi abatido.',
      _ when !animal.isOnFarm => '$tag saiu da fazenda.',
      _ => widget.whyNot?.call(animal) ?? '$tag não serve para esta tarefa.',
    };
  }

  /// Quem tem o número oficial terminado em [typed], contando o que ainda
  /// está na fila para subir.
  List<Animal> _officialEndingIn(String typed) {
    if (typed.length != _officialDigits || int.tryParse(typed) == null) {
      return const [];
    }
    final services = Services.of(context);
    return [
      for (final a in services.herd.animals)
        if (officialNumberOf(a, services.outbox)?.endsWith(typed) ?? false) a,
    ];
  }

  /// No meio dos 6 algarismos do oficial, lembra que falta: senão a pessoa
  /// para no "nenhum animal". Curto, para o teclado não sair do lugar.
  String _notFound() {
    final maybeOfficial =
        _typed.length >= 4 &&
        _typed.length < _officialDigits &&
        Services.of(
          context,
        ).herd.animals.any((a) => a.officialAnimalId?.isNotEmpty ?? false);
    return maybeOfficial
        ? 'Não achei $_typed. Oficial: 6 números.'
        : 'Nenhum animal com o número $_typed.';
  }

  /// Brinco reaproveitado: vale quem está na fazenda, não quem saiu.
  static Animal? _sameTag(List<Animal> animals) =>
      animals.where((a) => a.isOnFarm).firstOrNull ?? animals.firstOrNull;

  bool _allowed(Animal animal) =>
      animal.isOnFarm && (widget.where?.call(animal) ?? true);

  Widget _row(Animal animal, {bool official = false}) => AnimalRow(
    animal: animal,
    dense: true,
    // O número inteiro: o final é igual em todos os achados.
    official: official
        ? groupOfficial(officialNumberOf(animal, Services.of(context).outbox)!)
        : null,
    onTap: () => widget.onFound(animal),
  );

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final herd = Services.of(context).herd;
    return Focus(
      focusNode: rfidFocusNode,
      autofocus: true,
      onKeyEvent: onRfidKeyEvent,
      child: ListenableBuilder(
        listenable: herd,
        builder: (context, _) {
          final byTag = _typed.isEmpty
              ? const <Animal>[]
              : herd.matchingTag(_typed).where(_allowed).toList();
          final byOfficial = _officialEndingIn(_typed);
          final official = {
            for (final a in byOfficial)
              if (_allowed(a)) a.animalId,
          };
          final matches = [
            ...byTag,
            for (final a in byOfficial)
              if (_allowed(a) && !byTag.any((b) => b.animalId == a.animalId)) a,
          ];
          // Brinco reaproveitado: explica quem está na fazenda, não quem saiu.
          final refused = matches.isEmpty
              ? _sameTag(herd.byTag(_typed)) ?? byOfficial.firstOrNull
              : null;
          // Só um, ou o número exato: é ele, e aparece grudado no número. Com
          // o oficial no meio, mais de um achado é sempre escolha da pessoa.
          final best =
              matches.length == 1 ||
                  (official.isEmpty &&
                      matches.firstOrNull?.visualTagNumber == _typed)
              ? matches.first
              : null;
          // A escolha entre oficiais fica junto do número, não sob o teclado.
          final choice = best == null && official.isNotEmpty;
          final others = choice
              ? const <Animal>[]
              : matches.skip(best == null ? 0 : 1).toList();
          // No meio de um formulário há rodapé e bolinhas disputando a altura.
          final insideSteps =
              context.findAncestorWidgetOfExactType<GuidedSteps>() != null;
          final hint = _typed.isEmpty && _warning == null;
          return GuidedSplit(
            lead: [
              if (widget.skipLabel case final label?)
                NumberOrNot(
                  display: NumberDisplay(value: _typed),
                  notKey: widget.skipKey ?? const ValueKey('finder-skip'),
                  notLabel: label,
                  not: widget.skipped,
                  onNot: () {
                    setState(() => _typed = '');
                    widget.onSkip?.call();
                  },
                )
              else
                NumberDisplay(value: _typed),
              const SizedBox(height: TaSpace.sm),
              // Espaço reservado: o teclado não pode sair do lugar enquanto a
              // pessoa digita, senão o próximo dedo erra a tecla.
              ConstrainedBox(
                constraints: BoxConstraints(
                  minHeight: MediaQuery.textScalerOf(
                    context,
                  ).scale(_slotHeight),
                ),
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    Visibility(
                      visible: hint,
                      maintainSize: true,
                      maintainState: true,
                      maintainAnimation: true,
                      child: _ReaderHint(
                        empty: herd.animals.isEmpty,
                        note: widget.note,
                      ),
                    ),
                    if (_warning != null)
                      _Warning(_warning!)
                    else if (best != null)
                      _row(best, official: official.contains(best.animalId))
                    else if (choice)
                      Column(
                        mainAxisSize: MainAxisSize.min,
                        spacing: TaSpace.sm,
                        children: [
                          Text(
                            '${matches.length} animais. Toque no certo.',
                            textAlign: TextAlign.center,
                            style: t.titleMedium,
                          ),
                          for (final animal in matches.take(_maxResults))
                            _row(
                              animal,
                              official: official.contains(animal.animalId),
                            ),
                        ],
                      )
                    else if (!hint && matches.isEmpty)
                      _Warning(refused == null ? _notFound() : _whyNot(refused))
                    else if (!hint)
                      Text(
                        '${matches.length} animais. Digite mais.',
                        textAlign: TextAlign.center,
                        style: t.titleMedium,
                      ),
                  ],
                ),
              ),
              const SizedBox(height: TaSpace.sm),
            ],
            body: [
              NumberPad(
                value: _typed,
                compact: insideSteps,
                onChanged: (value) => setState(() {
                  _typed = value;
                  _warning = null;
                }),
              ),
            ],
            tail: [
              for (final animal in others.take(_maxResults)) ...[
                const SizedBox(height: TaSpace.sm),
                _row(animal),
              ],
            ],
          );
        },
      ),
    );
  }
}

/// Animal em linha: brinco desenhado, figura do sexo e peso.
class AnimalRow extends StatelessWidget {
  const AnimalRow({
    super.key,
    required this.animal,
    this.onTap,
    this.trailing,
    this.dense = false,
    this.official,
  });

  final Animal animal;
  final VoidCallback? onTap;
  final Widget? trailing;

  /// Número oficial já agrupado: mostrado quando foi por ele que se achou.
  final String? official;

  /// Menos folga em volta, para dividir a tela com o teclado.
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final sex = animal.sex == 'F' ? 'Fêmea' : 'Macho';
    final weight = animal.lastWeightKg > 0
        ? '${animal.lastWeightKg.toStringAsFixed(0)} kg'
        : 'sem peso';
    const radius = BorderRadius.all(TaRadius.rLg);
    return Semantics(
      button: onTap != null,
      label: [
        'Brinco ${animal.visualTagNumber}',
        sex,
        weight,
        if (official != null) 'número oficial $official',
      ].join(', '),
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        key: ValueKey('animal-row-${animal.animalId}'),
        color: TaColors.paper,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(color: TaColors.edge, width: 2),
        ),
        child: InkWell(
          borderRadius: radius,
          onTap: onTap,
          child: Padding(
            padding: EdgeInsets.all(dense ? TaSpace.sm : TaSpace.sm + 4),
            child: Row(
              children: [
                EarTag(number: animal.visualTagNumber, size: EarTagSize.small),
                const SizedBox(width: TaSpace.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Icon(
                            animal.sex == 'F' ? TaIcons.female : TaIcons.male,
                            size: 28,
                            color: TaColors.ink,
                          ),
                          const SizedBox(width: TaSpace.xs),
                          Flexible(child: Text(sex, style: t.titleLarge)),
                        ],
                      ),
                      Text(weight, style: t.bodyLarge),
                      if (official != null)
                        FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            official!,
                            style: GoogleFonts.splineSansMono(
                              textStyle: t.bodyLarge,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                trailing ??
                    (onTap == null
                        ? const SizedBox()
                        : Icon(
                            Icons.chevron_right,
                            size: 40,
                            color: TaColors.ink,
                          )),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ReaderHint extends StatelessWidget {
  const _ReaderHint({required this.empty, this.note});

  final bool empty;
  final String? note;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    if (empty) {
      return const _Warning(
        'A lista de animais ainda não chegou neste aparelho. '
        'Ligue a internet uma vez para baixar.',
      );
    }
    return Row(
      children: [
        Icon(
          note == null ? Icons.sensors : Icons.check_circle,
          size: 40,
          color: TaColors.pastureInk,
        ),
        const SizedBox(width: TaSpace.md),
        Expanded(
          child: Text(
            note ?? 'Passe o leitor ou digite o número',
            style: note == null ? t.titleMedium : t.titleLarge,
          ),
        ),
      ],
    );
  }
}

class _Warning extends StatelessWidget {
  const _Warning(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Semantics(
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.all(TaSpace.md),
        decoration: BoxDecoration(
          color: TaColors.clayBg,
          borderRadius: const BorderRadius.all(TaRadius.rMd),
        ),
        child: Row(
          children: [
            Icon(Icons.warning_amber_rounded, size: 34, color: TaColors.clay),
            const SizedBox(width: TaSpace.md),
            Expanded(
              child: Text(
                text,
                style: t.titleMedium!.copyWith(color: TaColors.clay),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
