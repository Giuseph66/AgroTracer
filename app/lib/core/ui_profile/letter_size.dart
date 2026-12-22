import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/tokens.dart';
import 'ui_preferences.dart';
import 'ui_profile_scope.dart';

/// Tamanho da letra escolhido no app, por cima do que o aparelho já pede.
enum LetterSize {
  normal('Boa', 1),
  big('Grande', 1.2),
  huge('Bem grande', 1.4);

  const LetterSize(this.label, this.factor);

  final String label;
  final double factor;

  static LetterSize? fromStorage(String? value) =>
      LetterSize.values.asNameMap()[value];
}

/// Aplica a letra escolhida ao app inteiro. O teto evita que letra grande no
/// aparelho e no app se multipliquem até a palavra não caber na tela.
class LetterSizeHost extends StatelessWidget {
  const LetterSizeHost({
    super.key,
    required this.preferences,
    required this.child,
  });

  static const _ceiling = 1.6;

  final UiPreferences preferences;
  final Widget child;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: preferences,
    builder: (context, child) {
      final device = MediaQuery.textScalerOf(context).scale(1);
      final wanted = device * preferences.letterSize.factor;
      return MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: TextScaler.linear(
            math.max(device, math.min(wanted, _ceiling)),
          ),
        ),
        child: child!,
      );
    },
    child: child,
  );
}

/// Três amostras de verdade: escolhe-se a letra que dá para ler, olhando para
/// ela, e a tela inteira muda na hora.
class LetterSizePicker extends StatelessWidget {
  const LetterSizePicker({super.key});

  @override
  Widget build(BuildContext context) {
    final preferences = UiProfileScope.of(context);
    final t = Theme.of(context).textTheme;
    return Column(
      children: [
        for (final size in LetterSize.values) ...[
          if (size != LetterSize.values.first)
            const SizedBox(height: TaSpace.md),
          _Sample(
            size: size,
            style: t.displayMedium!.copyWith(fontSize: 26 * size.factor),
            selected: preferences.letterSize == size,
            onTap: () => preferences.setLetterSize(size),
          ),
        ],
      ],
    );
  }
}

class _Sample extends StatelessWidget {
  const _Sample({
    required this.size,
    required this.style,
    required this.selected,
    required this.onTap,
  });

  final LetterSize size;
  final TextStyle style;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    const radius = BorderRadius.all(TaRadius.rLg);
    final fg = selected ? TaColors.stamp : TaColors.ink;
    return Semantics(
      button: true,
      selected: selected,
      label: 'Letra ${size.label}',
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: selected ? TaColors.tagYellow : TaColors.paper,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(
            color: selected ? TaColors.stamp : TaColors.edge,
            width: selected ? 4 : 2,
          ),
        ),
        child: InkWell(
          key: ValueKey('letter-${size.name}'),
          borderRadius: radius,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 104),
            child: Padding(
              padding: const EdgeInsets.all(TaSpace.md),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'Boi 4127',
                      // A amostra mostra o próprio tamanho, não o já escolhido.
                      textScaler: TextScaler.noScaling,
                      style: style.copyWith(color: fg),
                    ),
                  ),
                  if (selected) Icon(Icons.check_circle, size: 40, color: fg),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
