import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/tokens.dart';

/// Teclado de números da própria tela: teclas de luva, sempre no mesmo lugar.
///
/// Não usa campo de texto de propósito: um `TextField` roubaria o foco do
/// leitor RFID em modo teclado (`RfidHardwareCapture`) e abriria o teclado
/// pequeno do sistema por cima da tela.
class NumberPad extends StatelessWidget {
  const NumberPad({
    super.key,
    required this.value,
    required this.onChanged,
    this.maxLength = 6,
    this.decimal = false,
    this.keyHeight = 76,
  });

  /// Texto digitado até agora, com vírgula se [decimal].
  final String value;
  final ValueChanged<String> onChanged;
  final int maxLength;

  /// Mostra a vírgula (peso). Aceita uma casa depois dela.
  final bool decimal;
  final double keyHeight;

  void _press(String key) {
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
    if (value.isEmpty) return;
    HapticFeedback.selectionClick();
    onChanged(value.substring(0, value.length - 1));
  }

  @override
  Widget build(BuildContext context) {
    return Center(
      child: ConstrainedBox(
        // Em tablet as teclas não esticam até virar faixa.
        constraints: const BoxConstraints(maxWidth: 520),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final row in const [
              ['1', '2', '3'],
              ['4', '5', '6'],
              ['7', '8', '9'],
            ])
              Padding(
                padding: const EdgeInsets.only(bottom: TaSpace.sm),
                child: _row([for (final key in row) _digit(key)]),
              ),
            _row([
              decimal ? _digit(',', semantics: 'vírgula') : const SizedBox(),
              _digit('0'),
              _key(
                keyName: 'erase',
                semantics: 'Apagar',
                onTap: _erase,
                child: Icon(
                  Icons.backspace_outlined,
                  size: 34,
                  color: TaColors.ink,
                ),
              ),
            ]),
          ],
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

  Widget _digit(String key, {String? semantics}) => _key(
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
          height: keyHeight,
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
                style: t.displayLarge!.copyWith(fontSize: 60, height: 1.1),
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

/// "432,5" → 432.5; vazio ou incompleto → nulo.
double? parsePadNumber(String value) =>
    double.tryParse(value.replaceAll(',', '.'));
