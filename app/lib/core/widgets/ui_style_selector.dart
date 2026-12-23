import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/tokens.dart';
import '../ui_profile/ui_profile_scope.dart';
import '../ui_profile/ui_style.dart';
import 'common.dart';
import 'equal_height_grid.dart';
import 'switch_interface.dart';

/// "Estilo da tela": Padrão, Cartões grandes ou Passo a passo. Depois de
/// confirmada vale para o app inteiro e fica gravado para quem está na sessão.
class UiStyleSelector extends StatelessWidget {
  const UiStyleSelector({super.key});

  @override
  Widget build(BuildContext context) {
    final prefs = UiProfileScope.of(context);
    final current = prefs.style;
    final t = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SectionLabel('Estilo da tela'),
        const SizedBox(height: TaSpace.sm),
        EqualHeightGrid(
          columnsFor: (width) => width >= 900 ? 3 : 1,
          children: [
            for (final style in UiStyle.values)
              _StyleCard(
                key: ValueKey('ui-style-${style.name}'),
                style: style,
                selected: style == current,
                onTap: () {
                  HapticFeedback.selectionClick();
                  if (style == current) return;
                  unawaited(
                    switchInterface(context, name: style.label, style: style),
                  );
                },
              ),
          ],
        ),
        const SizedBox(height: TaSpace.sm),
        Text(
          'Muda cor, tamanho da letra e dos botões em todas as telas. '
          'Fica guardado para você neste aparelho.',
          style: t.bodySmall,
        ),
      ],
    );
  }
}

class _StyleCard extends StatelessWidget {
  const _StyleCard({
    super.key,
    required this.style,
    required this.selected,
    required this.onTap,
  });

  final UiStyle style;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    const radius = BorderRadius.all(TaRadius.rLg);

    // Seleção não depende só de cor: borda grossa, visto e "Em uso".
    return Semantics(
      button: true,
      selected: selected,
      label: '${style.label}. ${style.description}',
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: TaColors.paper,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(
            color: selected ? TaColors.tagYellowDeep : TaColors.line,
            width: selected ? 3 : TaMetrics.cardBorder,
          ),
        ),
        child: InkWell(
          onTap: onTap,
          borderRadius: radius,
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: TaMetrics.tap + 20),
            child: Padding(
              padding: const EdgeInsets.all(TaSpace.md),
              child: Row(
                children: [
                  _Preview(palette: style.palette, guided: style.isGuided),
                  const SizedBox(width: TaSpace.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(style.label, style: t.titleMedium),
                        Text(style.description, style: t.bodySmall),
                      ],
                    ),
                  ),
                  const SizedBox(width: TaSpace.sm),
                  if (selected)
                    Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.check_circle, color: TaColors.ink),
                        Text(
                          'Em uso',
                          style: t.bodySmall!.copyWith(
                            color: TaColors.ink,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    )
                  else
                    Icon(Icons.radio_button_unchecked, color: TaColors.inkSoft),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Miniatura do estilo, desenhada com a paleta dele (não a que está em uso):
/// a pessoa vê como vai ficar antes de tocar.
class _Preview extends StatelessWidget {
  const _Preview({required this.palette, required this.guided});

  final TaPalette palette;
  final bool guided;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 64,
      height: 72,
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(
        color: palette.paperDim,
        borderRadius: const BorderRadius.all(TaRadius.rSm),
        border: Border.all(color: palette.edge, width: 1.5),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(height: 12, color: palette.pasture),
          const SizedBox(height: 4),
          // Padrão: grade de blocos; Cartões: blocos maiores; Passo a passo:
          // um botão gigante só.
          Expanded(
            child: guided
                ? _block(palette.tagYellow, palette.stamp)
                : Row(
                    children: [
                      Expanded(child: _block(palette.tagYellow, palette.stamp)),
                      const SizedBox(width: 3),
                      Expanded(child: _block(palette.paper, palette.ink)),
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  Widget _block(Color bg, Color fg) => Container(
    alignment: Alignment.center,
    decoration: BoxDecoration(
      color: bg,
      borderRadius: const BorderRadius.all(Radius.circular(4)),
      border: Border.all(color: palette.edge.withValues(alpha: .6)),
    ),
    child: Text(
      'Aa',
      style: TextStyle(
        color: fg,
        fontWeight: FontWeight.w800,
        fontSize: guided ? 20 : 12,
      ),
    ),
  );
}
