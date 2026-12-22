import 'package:flutter/material.dart';

import '../theme/tokens.dart';

/// Leiaute para tablet (10 a 11 polegadas) e tela deitada. Em pé ou no celular
/// comum tudo continua numa coluna só.
///
/// Decide pela tela (`MediaQuery`), não por `LayoutBuilder`: várias peças ficam
/// dentro de `IntrinsicHeight`.
bool isWideScreen(BuildContext context) {
  final size = MediaQuery.sizeOf(context);
  return size.width >= 720 && size.width > size.height;
}

/// Tela deitada de celular: faixas do alto e de baixo encolhem para sobrar
/// altura ao teclado.
bool isShortScreen(BuildContext context) =>
    MediaQuery.sizeOf(context).height < 500;

/// Duas colunas quando a tela é larga: [lead] (pergunta, figura, o que foi
/// digitado) de um lado e [body] (teclado, ações) do outro. Numa coluna só a
/// ordem é [lead], [body], [tail]; na tela larga [tail] vai embaixo de [lead].
class GuidedSplit extends StatelessWidget {
  const GuidedSplit({
    super.key,
    required this.lead,
    required this.body,
    this.tail = const [],
    this.leadFlex = 1,
    this.bodyFlex = 1,
  });

  final List<Widget> lead;
  final List<Widget> body;
  final List<Widget> tail;
  final int leadFlex;
  final int bodyFlex;

  @override
  Widget build(BuildContext context) {
    Widget column(List<Widget> children) => Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: children,
    );
    if (!isWideScreen(context)) return column([...lead, ...body, ...tail]);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(flex: leadFlex, child: column([...lead, ...tail])),
        const SizedBox(width: TaSpace.lg),
        Expanded(flex: bodyFlex, child: column(body)),
      ],
    );
  }
}

/// Lista de escolhas ou cartões: duas colunas na tela larga, na mesma ordem de
/// leitura (esquerda, direita, próxima linha).
class GuidedList extends StatelessWidget {
  const GuidedList({
    super.key,
    required this.children,
    this.spacing = TaSpace.md,
  });

  final List<Widget> children;
  final double spacing;

  @override
  Widget build(BuildContext context) {
    Widget column(Iterable<Widget> items) => Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: spacing,
      children: items.toList(),
    );
    if (!isWideScreen(context) || children.length < 2) return column(children);
    Iterable<Widget> half(int rest) => [
      for (var i = rest; i < children.length; i += 2) children[i],
    ];
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(child: column(half(0))),
        SizedBox(width: spacing),
        Expanded(child: column(half(1))),
      ],
    );
  }
}

/// Margens que centralizam uma lista na largura confortável sem tirar dela a
/// montagem sob demanda.
EdgeInsets centeredPadding(BuildContext context, double max) {
  final side = (MediaQuery.sizeOf(context).width - max) / 2;
  return EdgeInsets.symmetric(
    horizontal: side > TaSpace.md ? side : TaSpace.md,
    vertical: TaSpace.md,
  );
}
