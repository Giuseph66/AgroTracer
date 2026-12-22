import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../domain/models.dart';
import '../hardware/rfid_hardware_capture.dart';
import '../services.dart';
import '../theme/tokens.dart';
import 'ear_tag.dart';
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
  });

  final ValueChanged<Animal> onFound;

  /// Leitor bipou um chip sem cadastro.
  final ValueChanged<String>? onUnknownRfid;

  /// Restringe quem pode ser escolhido (ex.: só fêmeas). O padrão é todo
  /// animal que está na fazenda.
  final bool Function(Animal animal)? where;

  @override
  State<AnimalFinder> createState() => _AnimalFinderState();
}

class _AnimalFinderState extends State<AnimalFinder>
    with RfidHardwareCapture<AnimalFinder> {
  static const _maxResults = 6;

  String _typed = '';
  String? _warning;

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
        (code.length <= 6 ? herd.byTag(code).firstOrNull : null);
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
      _ when !animal.isOnFarm => '$tag não está mais na fazenda.',
      _ => '$tag não serve para esta tarefa.',
    };
  }

  bool _allowed(Animal animal) =>
      animal.isOnFarm && (widget.where?.call(animal) ?? true);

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
          final matches = _typed.isEmpty
              ? const <Animal>[]
              : herd.matchingTag(_typed).where(_allowed).toList();
          final refused = matches.isEmpty
              ? herd.byTag(_typed).firstOrNull
              : null;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_warning != null) ...[
                _Warning(_warning!),
                const SizedBox(height: TaSpace.md),
              ],
              _ReaderHint(empty: herd.animals.isEmpty),
              const SizedBox(height: TaSpace.md),
              NumberDisplay(value: _typed),
              const SizedBox(height: TaSpace.sm),
              for (final animal in matches.take(_maxResults)) ...[
                AnimalRow(animal: animal, onTap: () => widget.onFound(animal)),
                const SizedBox(height: TaSpace.sm),
              ],
              if (matches.length > _maxResults)
                Padding(
                  padding: const EdgeInsets.only(bottom: TaSpace.sm),
                  child: Text(
                    'Digite mais um número. São ${matches.length} animais.',
                    textAlign: TextAlign.center,
                    style: t.bodyLarge,
                  ),
                ),
              if (_typed.isNotEmpty && matches.isEmpty) ...[
                _Warning(
                  refused == null
                      ? 'Nenhum animal com o número $_typed.'
                      : _whyNot(refused),
                ),
                const SizedBox(height: TaSpace.sm),
              ],
              NumberPad(
                value: _typed,
                onChanged: (value) => setState(() {
                  _typed = value;
                  _warning = null;
                }),
              ),
            ],
          );
        },
      ),
    );
  }
}

/// Animal em linha: brinco desenhado, figura do sexo e peso.
class AnimalRow extends StatelessWidget {
  const AnimalRow({super.key, required this.animal, this.onTap, this.trailing});

  final Animal animal;
  final VoidCallback? onTap;
  final Widget? trailing;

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
      label: 'Brinco ${animal.visualTagNumber}, $sex, $weight',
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
            padding: const EdgeInsets.all(TaSpace.sm + 4),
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
  const _ReaderHint({required this.empty});

  final bool empty;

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
        Icon(Icons.sensors, size: 40, color: TaColors.pastureInk),
        const SizedBox(width: TaSpace.md),
        Expanded(
          child: Text(
            'Passe o leitor no brinco ou digite o número',
            style: t.titleMedium,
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
