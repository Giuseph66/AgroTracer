import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/tokens.dart';
import 'adaptive.dart';

/// Teclado de números da própria tela: teclas de luva, sempre no mesmo lugar.
///
/// Não usa campo de texto de propósito: um `TextField` roubaria o foco do
/// leitor RFID em modo teclado (`RfidHardwareCapture`) e abriria o teclado
/// pequeno do sistema por cima da tela.
class NumberPad extends StatefulWidget {
  const NumberPad({
    super.key,
    required this.value,
    required this.onChanged,
    this.maxLength = 6,
    this.decimal = false,
    this.compact = false,
  });

  /// Texto digitado até agora, com vírgula se [decimal].
  final String value;
  final ValueChanged<String> onChanged;
  final int maxLength;

  /// Mostra a vírgula (peso). Aceita uma casa depois dela.
  final bool decimal;

  /// Pergunta com mais coisa na tela: deita o teclado também em celular comum.
  /// O peso ([decimal]) sempre deita: em cima vão o brinco e o aviso.
  final bool compact;

  static const _flatBelow = 700.0;

  /// Celular comum de 800 pontos: cabe a tecla grande, mas não o visor grande
  /// junto.
  static const _smallDisplayBelow = 760.0;

  /// Aparelho antigo, de tela curta: as peças em volta também encolhem.
  static bool isLowScreen(BuildContext context) =>
      usableHeight(context) < _flatBelow;

  /// Altura sem as barras do aparelho, em "telas de letra comum": com letra
  /// grande os textos em volta crescem e sobra menos para as teclas.
  static double usableHeight(BuildContext context) {
    final view = View.of(context);
    final height =
        MediaQuery.sizeOf(context).height -
        view.viewPadding.top / view.devicePixelRatio -
        view.viewPadding.bottom / view.devicePixelRatio;
    return height / max(1, MediaQuery.textScalerOf(context).scale(1));
  }

  @override
  State<NumberPad> createState() => _NumberPadState();
}

class _NumberPadState extends State<NumberPad> {
  @override
  void initState() {
    super.initState();
    // Tela curta com letra bem grande: se mesmo encolhido não couber, a pergunta
    // sobe (a voz já a leu) e o teclado aparece inteiro.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || Scrollable.maybeOf(context) == null) return;
      Scrollable.ensureVisible(
        context,
        alignmentPolicy: ScrollPositionAlignmentPolicy.keepVisibleAtEnd,
      );
    });
  }

  void _press(String key) {
    final NumberPad(:value, :onChanged, :maxLength, :decimal) = widget;
    HapticFeedback.selectionClick();
    if (key == ',') {
      if (value.isNotEmpty && !value.contains(',')) onChanged('$value,');
      return;
    }
    if (value.length >= maxLength) return;
    final comma = value.indexOf(',');
    if (comma >= 0 && value.length - comma > 1) return;
    onChanged(decimal && value == '0' ? key : '$value$key');
  }

  void _erase() {
    final NumberPad(:value, :onChanged) = widget;
    if (value.isEmpty) return;
    HapticFeedback.selectionClick();
    onChanged(value.substring(0, value.length - 1));
  }

  @override
  Widget build(BuildContext context) {
    final NumberPad(:decimal, :compact) = widget;
    final height = NumberPad.usableHeight(context);
    // Tecla que só aparece rolando não existe para quem não lê: o teclado
    // inteiro tem de caber. Em tela baixa ele deita (4 colunas, 3 linhas).
    // Na tela larga o teclado tem a coluna só para ele: teclas maiores.
    final wide = isWideScreen(context);
    final flat =
        height < NumberPad._flatBelow ||
        ((compact || decimal) && !wide && height < 850);
    final key = flat
        ? 58.0
        : (height >= 850 || (wide && height >= 750) ? 76.0 : 60.0);
    Widget digit(String name, {String? semantics}) =>
        _digit(name, key, semantics: semantics);
    final comma = decimal ? digit(',', semantics: 'vírgula') : const SizedBox();
    final erase = _key(
      keyName: 'erase',
      semantics: 'Apagar',
      height: key,
      onTap: _erase,
      child: Icon(Icons.backspace_outlined, size: 34, color: TaColors.ink),
    );
    final rows = flat
        ? [
            [digit('1'), digit('2'), digit('3'), erase],
            [digit('4'), digit('5'), digit('6'), comma],
            [digit('7'), digit('8'), digit('9'), digit('0')],
          ]
        : [
            [digit('1'), digit('2'), digit('3')],
            [digit('4'), digit('5'), digit('6')],
            [digit('7'), digit('8'), digit('9')],
            [comma, digit('0'), erase],
          ];
    return Center(
      child: ConstrainedBox(
        // Em tablet as teclas não esticam até virar faixa.
        constraints: const BoxConstraints(maxWidth: 520),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          spacing: TaSpace.sm,
          children: [for (final row in rows) _row(row)],
        ),
      ),
    );
  }

  Widget _row(List<Widget> keys) => Row(
    children: [
      for (var i = 0; i < keys.length; i++) ...[
        if (i > 0) const SizedBox(width: TaSpace.sm),
        Expanded(child: keys[i]),
      ],
    ],
  );

  Widget _digit(String key, double height, {String? semantics}) => _key(
    height: height,
    keyName: key,
    semantics: semantics ?? key,
    onTap: () => _press(key),
    child: Builder(
      builder: (context) => Text(
        key,
        textScaler: TextScaler.noScaling,
        style: Theme.of(
          context,
        ).textTheme.displayMedium!.copyWith(fontSize: 34, height: 1),
      ),
    ),
  );

  Widget _key({
    required String keyName,
    required String semantics,
    required double height,
    required VoidCallback onTap,
    required Widget child,
  }) => Semantics(
    button: true,
    label: semantics,
    excludeSemantics: true,
    onTap: onTap,
    child: Material(
      key: ValueKey('pad-$keyName'),
      color: TaColors.paper,
      shape: RoundedRectangleBorder(
        borderRadius: const BorderRadius.all(TaRadius.rMd),
        side: BorderSide(color: TaColors.edge, width: 2),
      ),
      child: InkWell(
        borderRadius: const BorderRadius.all(TaRadius.rMd),
        canRequestFocus: false,
        onTap: onTap,
        child: SizedBox(
          height: height,
          child: Center(child: child),
        ),
      ),
    ),
  );
}

/// Visor do que foi digitado. Vazio mostra o traço, nunca zero.
class NumberDisplay extends StatelessWidget {
  const NumberDisplay({super.key, required this.value, this.unit});

  final String value;
  final String? unit;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final small =
        NumberPad.usableHeight(context) < NumberPad._smallDisplayBelow;
    return Semantics(
      label: value.isEmpty ? 'Nada digitado' : '$value ${unit ?? ''}'.trim(),
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.symmetric(
          horizontal: TaSpace.md,
          vertical: TaSpace.sm,
        ),
        decoration: BoxDecoration(
          color: TaColors.paper,
          borderRadius: const BorderRadius.all(TaRadius.rLg),
          border: Border.all(
            color: value.isEmpty ? TaColors.edge : TaColors.tagYellow,
            width: 3,
          ),
        ),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              Text(
                value.isEmpty ? '–' : value,
                textScaler: TextScaler.noScaling,
                style: t.displayLarge!.copyWith(
                  fontSize: small ? 44 : 60,
                  height: 1.1,
                ),
              ),
              if (unit != null) ...[
                const SizedBox(width: TaSpace.sm),
                Text(
                  unit!,
                  textScaler: TextScaler.noScaling,
                  style: t.titleLarge!.copyWith(color: TaColors.inkSoft),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Visor e teclado juntos: quem digita vê o número que digitou.
class NumberEntry extends StatelessWidget {
  const NumberEntry({
    super.key,
    required this.value,
    required this.onChanged,
    this.unit,
    this.maxLength = 6,
  });

  final String value;
  final ValueChanged<String> onChanged;
  final String? unit;
  final int maxLength;

  @override
  Widget build(BuildContext context) => GuidedSplit(
    lead: [
      NumberDisplay(value: value, unit: unit),
      const SizedBox(height: TaSpace.sm),
    ],
    body: [
      NumberPad(value: value, maxLength: maxLength, onChanged: onChanged),
    ],
  );
}

/// O número e, ao lado, a saída para quem não o tem. Lado a lado para o teclado
/// inteiro caber embaixo sem rolar.
class NumberOrNot extends StatelessWidget {
  const NumberOrNot({
    super.key,
    required this.display,
    required this.notKey,
    required this.notLabel,
    required this.not,
    required this.onNot,
  });

  final Widget display;
  final Key notKey;
  final String notLabel;
  final bool not;
  final VoidCallback onNot;

  @override
  Widget build(BuildContext context) {
    final ink = not ? TaColors.stamp : TaColors.ink;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(flex: 3, child: display),
          const SizedBox(width: TaSpace.sm),
          Expanded(
            flex: 2,
            child: Semantics(
              button: true,
              selected: not,
              label: notLabel,
              excludeSemantics: true,
              onTap: onNot,
              child: Material(
                key: notKey,
                color: not ? TaColors.tagYellow : TaColors.paper,
                shape: RoundedRectangleBorder(
                  borderRadius: const BorderRadius.all(TaRadius.rLg),
                  side: BorderSide(color: TaColors.edge, width: 2),
                ),
                child: InkWell(
                  borderRadius: const BorderRadius.all(TaRadius.rLg),
                  onTap: onNot,
                  child: Padding(
                    padding: const EdgeInsets.all(TaSpace.xs),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(not ? Icons.check : Icons.block, color: ink),
                        Text(
                          notLabel,
                          textAlign: TextAlign.center,
                          style: Theme.of(
                            context,
                          ).textTheme.titleMedium!.copyWith(color: ink),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// "432,5" → 432.5; vazio ou incompleto → nulo.
double? parsePadNumber(String value) =>
    double.tryParse(value.replaceAll(',', '.'));
