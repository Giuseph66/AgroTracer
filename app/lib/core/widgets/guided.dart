import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/tokens.dart';
import '../voice/voice.dart';
import 'adaptive.dart';
import 'number_pad.dart';

/// Peças do estilo Passo a passo (Direção B do Novo Design): uma pergunta por
/// tela, no máximo três botões gigantes, "Voltar" e "Próximo" sempre nos
/// mesmos lugares e confirmação em tela fixa — nada que some sozinho.

/// Faixa do alto fora do Início: um botão "Início" grande, sempre no mesmo
/// lugar, para quem se perdeu voltar ao começo com um toque.
class GuidedTopBar extends StatelessWidget {
  const GuidedTopBar({super.key, required this.onHome, this.title});

  final VoidCallback onHome;
  final String? title;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final home = OutlinedButton.icon(
      key: const ValueKey('guided-home'),
      style: OutlinedButton.styleFrom(
        foregroundColor: TaColors.paperInk,
        side: BorderSide(color: TaColors.paperInkSoft, width: 3),
        minimumSize: Size(0, isShortScreen(context) ? 64 : 72),
      ),
      onPressed: onHome,
      icon: const Icon(Icons.home_outlined),
      label: const Text('Início'),
    );
    return Container(
      color: TaColors.pasture,
      padding: EdgeInsets.only(
        top: MediaQuery.paddingOf(context).top + TaSpace.sm,
        left: TaSpace.md,
        right: TaSpace.md,
        bottom: TaSpace.sm,
      ),
      child: Row(
        children: [
          // Letra muito grande: o botão encolhe em vez de vazar.
          if (title == null)
            Expanded(
              child: Align(
                alignment: Alignment.centerLeft,
                child: FittedBox(fit: BoxFit.scaleDown, child: home),
              ),
            )
          else ...[
            home,
            const SizedBox(width: TaSpace.md),
            Expanded(
              child: Text(
                title!,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: t.titleLarge!.copyWith(color: TaColors.paperInk),
              ),
            ),
          ],
          const ListenButton(null),
        ],
      ),
    );
  }
}

/// Moldura de uma tela guiada avulsa (fora dos passos): "Voltar" e "Ouvir"
/// sempre nos mesmos cantos, pergunta grande e conteúdo com largura contida em
/// tablet. [footer] fica fixo embaixo.
class GuidedPage extends StatelessWidget {
  const GuidedPage({
    super.key,
    required this.title,
    required this.question,
    required this.children,
    this.hint,
    this.footer,
    this.onBack,
    this.speech,
  });

  final String title;
  final String question;
  final String? hint;
  final List<Widget> children;
  final Widget? footer;
  final VoidCallback? onBack;

  /// O que a voz diz; sem isso, a pergunta e a dica.
  final String? speech;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final spoken = speech ?? [question, ?hint].join('. ');
    return AutoSpeak(
      text: spoken,
      child: Scaffold(
        appBar: guidedAppBar(
          context,
          title: title,
          speech: spoken,
          onBack: onBack,
        ),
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
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ReadAloud(
                            text: question,
                            child: Text(
                              question,
                              style: t.displayMedium!.copyWith(fontSize: 32),
                            ),
                          ),
                          if (hint != null) ...[
                            const SizedBox(height: TaSpace.xs),
                            ReadAloud(
                              text: hint!,
                              child: Text(
                                hint!,
                                style: t.bodyLarge!.copyWith(
                                  color: TaColors.inkSoft,
                                ),
                              ),
                            ),
                          ],
                          const SizedBox(height: TaSpace.md),
                          ReadAloud.rest(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: children,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              if (footer != null) GuidedFooter(child: footer!),
            ],
          ),
        ),
      ),
    );
  }
}

/// Faixa do alto das telas guiadas, com espaço para o botão "Ouvir".
PreferredSizeWidget guidedAppBar(
  BuildContext context, {
  required String title,
  required String speech,
  VoidCallback? onBack,
}) => AppBar(
  toolbarHeight: isShortScreen(context) ? 68 : 84,
  titleSpacing: Navigator.of(context).canPop() || onBack != null
      ? 0
      : TaSpace.md,
  // Encolhe antes de cortar: "Receber ga…" não diz nada.
  title: FittedBox(fit: BoxFit.scaleDown, child: Text(title)),
  backgroundColor: TaColors.pasture,
  foregroundColor: TaColors.paperInk,
  leadingWidth: 72,
  leading: Navigator.of(context).canPop() || onBack != null
      ? IconButton(
          key: const ValueKey('guided-appbar-back'),
          tooltip: 'Voltar',
          iconSize: 40,
          onPressed: onBack ?? () => Navigator.of(context).maybePop(),
          icon: const Icon(Icons.arrow_back),
        )
      : null,
  actions: [
    Padding(
      padding: const EdgeInsets.only(right: TaSpace.md),
      child: Center(child: ListenButton(speech)),
    ),
  ],
);

/// Em tablet deitado o conteúdo não estica de ponta a ponta: linha comprida e
/// botão de meio metro são ruins de ler e de acertar.
class GuidedWidth extends StatelessWidget {
  const GuidedWidth({super.key, required this.child});

  static const max = 760.0;

  /// Com duas colunas cabe mais.
  static const wideMax = 1080.0;
  final Widget child;

  @override
  Widget build(BuildContext context) => Center(
    child: ConstrainedBox(
      constraints: BoxConstraints(
        maxWidth: isWideScreen(context) ? wideMax : max,
      ),
      child: child,
    ),
  );
}

class GuidedFooter extends StatelessWidget {
  const GuidedFooter({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
    padding: EdgeInsets.all(isShortScreen(context) ? TaSpace.sm : TaSpace.md),
    decoration: BoxDecoration(
      color: TaColors.paperDim,
      border: Border(top: BorderSide(color: TaColors.line, width: 2)),
    ),
    child: GuidedWidth(child: child),
  );
}

/// Figura grande e palavra: escolha que se entende sem ler (macho/fêmea,
/// causa da morte, motivo da troca). Use em `EqualHeightGrid` ou `Row`.
class GuidedPicture extends StatelessWidget {
  const GuidedPicture({
    super.key,
    this.icon,
    this.picture,
    required this.label,
    this.detail,
    required this.selected,
    required this.onTap,
  }) : assert((icon == null) != (picture == null), 'ícone ou desenho');

  final IconData? icon;

  /// Desenho próprio, quando nenhum ícone diz o que é.
  final Widget? picture;
  final String label;
  final String? detail;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    const radius = BorderRadius.all(TaRadius.rLg);
    final fg = selected ? TaColors.stamp : TaColors.ink;
    return ReadAloud(
      text: label,
      child: Semantics(
        button: true,
        selected: selected,
        label: detail == null ? label : '$label. $detail',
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
            borderRadius: radius,
            onTap: () {
              HapticFeedback.selectionClick();
              onTap();
            },
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 150),
              child: Padding(
                // Lado estreito: "Corrimento" cabe sem quebrar no meio.
                padding: const EdgeInsets.symmetric(
                  horizontal: TaSpace.sm,
                  vertical: TaSpace.md,
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Stack(
                      clipBehavior: Clip.none,
                      children: [
                        picture ?? Icon(icon, size: 72, color: fg),
                        if (selected)
                          Positioned(
                            right: -22,
                            top: -8,
                            child: Icon(
                              Icons.check_circle,
                              size: 32,
                              color: fg,
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: TaSpace.sm),
                    Text(
                      label,
                      textAlign: TextAlign.center,
                      style: t.titleLarge!.copyWith(color: fg),
                    ),
                    if (detail != null)
                      Text(
                        detail!,
                        textAlign: TextAlign.center,
                        style: t.bodyMedium!.copyWith(color: fg),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Botão gigante do Início: ícone em cima, palavra embaixo, área inteira
/// tocável. [primary] = amarelo-brinco (no máximo dois por tela).
class GuidedBigButton extends StatelessWidget {
  const GuidedBigButton({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.primary = false,
    this.badgeCount = 0,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool primary;
  final int badgeCount;

  /// Duas colunas no telefone, três ou quatro no tablet; com a letra grande do
  /// aparelho, menos colunas em vez de palavra partida.
  static int columnsFor(BuildContext context, double width) =>
      (width / MediaQuery.textScalerOf(context).scale(150)).floor().clamp(1, 4);

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final fg = primary ? TaColors.stamp : TaColors.ink;
    const radius = BorderRadius.all(Radius.circular(28));
    return ReadAloud(
      text: label,
      child: Semantics(
        button: true,
        label: badgeCount > 0 ? '$label, $badgeCount para resolver' : label,
        onTap: onTap,
        excludeSemantics: true,
        child: Material(
          color: primary ? TaColors.tagYellow : TaColors.paper,
          shape: RoundedRectangleBorder(
            borderRadius: radius,
            side: BorderSide(
              color: primary ? TaColors.stamp : TaColors.edge,
              width: 3,
            ),
          ),
          child: InkWell(
            borderRadius: radius,
            onTap: () {
              HapticFeedback.selectionClick();
              onTap();
            },
            child: ConstrainedBox(
              // Tablet tem altura de sobra: figura com mais área de toque.
              constraints: BoxConstraints(
                minHeight: MediaQuery.sizeOf(context).shortestSide >= 600
                    ? 200
                    : 148,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: TaSpace.sm,
                  vertical: TaSpace.md,
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Badge(
                      isLabelVisible: badgeCount > 0,
                      backgroundColor: TaColors.clay,
                      textColor: TaColors.onClay,
                      label: Text('$badgeCount'),
                      child: Icon(icon, size: 76, color: fg),
                    ),
                    const SizedBox(height: TaSpace.sm),
                    Text(
                      label,
                      textAlign: TextAlign.center,
                      style: t.titleLarge!.copyWith(
                        color: fg,
                        fontSize: 23,
                        height: 1.1,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Linha grande de lista ("Mais coisas", ajustes): ícone, palavra e seta.
class GuidedRow extends StatelessWidget {
  const GuidedRow({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.detail,
  });

  final IconData icon;
  final String label;
  final String? detail;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    const radius = BorderRadius.all(TaRadius.rLg);
    return ReadAloud(
      text: label,
      child: Semantics(
        button: true,
        label: detail == null ? label : '$label. $detail',
        onTap: onTap,
        excludeSemantics: true,
        child: Material(
          color: TaColors.paper,
          shape: RoundedRectangleBorder(
            borderRadius: radius,
            side: BorderSide(color: TaColors.edge, width: 2),
          ),
          child: InkWell(
            borderRadius: radius,
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 104),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: TaSpace.md,
                  vertical: TaSpace.md,
                ),
                child: Row(
                  children: [
                    Container(
                      width: 64,
                      height: 64,
                      decoration: BoxDecoration(
                        color: TaColors.pasture,
                        borderRadius: const BorderRadius.all(TaRadius.rMd),
                      ),
                      child: Icon(icon, size: 36, color: TaColors.tagYellow),
                    ),
                    const SizedBox(width: TaSpace.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(label, style: t.titleLarge),
                          if (detail != null) Text(detail!, style: t.bodySmall),
                        ],
                      ),
                    ),
                    Icon(Icons.chevron_right, size: 40, color: TaColors.ink),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Opção grande de pergunta. A marcação não depende só de cor: borda grossa,
/// quadrado preenchido com visto e leitor de tela dizendo "selecionado".
class GuidedChoice extends StatelessWidget {
  const GuidedChoice({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.detail,
    this.detailAlert = false,
    this.leading,
    this.multiple = false,
  });

  final String label;
  final String? detail;

  /// Detalhe que pede cuidado (carência): cor de alerta e ícone de relógio.
  final bool detailAlert;
  final Widget? leading;
  final bool selected;
  final bool multiple;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    const radius = BorderRadius.all(TaRadius.rLg);
    return ReadAloud(
      text: label,
      child: Semantics(
        button: true,
        selected: selected,
        checked: multiple ? selected : null,
        label: detail == null ? label : '$label. $detail',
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
                padding: const EdgeInsets.symmetric(
                  horizontal: TaSpace.md,
                  vertical: TaSpace.md,
                ),
                child: Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: selected
                            ? TaColors.tagYellow
                            : Colors.transparent,
                        shape: multiple ? BoxShape.rectangle : BoxShape.circle,
                        borderRadius: multiple
                            ? const BorderRadius.all(TaRadius.rSm)
                            : null,
                        border: Border.all(
                          color: selected ? TaColors.stamp : TaColors.edge,
                          width: 3,
                        ),
                      ),
                      child: selected
                          ? Icon(Icons.check, size: 30, color: TaColors.stamp)
                          : null,
                    ),
                    const SizedBox(width: TaSpace.md),
                    if (leading != null) ...[
                      leading!,
                      const SizedBox(width: TaSpace.md),
                    ],
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(label, style: t.titleLarge),
                          if (detail != null)
                            Row(
                              children: [
                                if (detailAlert) ...[
                                  Icon(
                                    Icons.timer_outlined,
                                    size: 22,
                                    color: TaColors.clay,
                                  ),
                                  const SizedBox(width: TaSpace.xs),
                                ],
                                Expanded(
                                  child: Text(
                                    detail!,
                                    style: t.bodyMedium!.copyWith(
                                      color: detailAlert
                                          ? TaColors.clay
                                          : TaColors.inkSoft,
                                      fontWeight: detailAlert
                                          ? FontWeight.w700
                                          : null,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Botão secundário do rodapé ("Voltar", "Início"): ícone em cima e palavra
/// embaixo, para caber inteiro na coluna estreita sem quebrar a palavra.
class GuidedFootButton extends StatelessWidget {
  const GuidedFootButton({
    super.key,
    required this.icon,
    required this.label,
    required this.onPressed,
    this.primary = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onPressed;

  /// Ação principal do rodapé: botão cheio, com a palavra sempre inteira.
  final bool primary;

  @override
  Widget build(BuildContext context) {
    final minimumSize = Size(0, NumberPad.isLowScreen(context) ? 64 : 88);
    const padding = EdgeInsets.all(TaSpace.sm);
    final child = Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 30),
        const SizedBox(height: 2),
        FittedBox(fit: BoxFit.scaleDown, child: Text(label, maxLines: 1)),
      ],
    );
    return primary
        ? FilledButton(
            style: FilledButton.styleFrom(
              minimumSize: minimumSize,
              padding: padding,
            ),
            onPressed: onPressed,
            child: child,
          )
        : OutlinedButton(
            style: OutlinedButton.styleFrom(
              minimumSize: minimumSize,
              padding: padding,
            ),
            onPressed: onPressed,
            child: child,
          );
  }
}

/// Uma pergunta do formulário guiado.
class GuidedStep {
  const GuidedStep({
    required this.question,
    required this.builder,
    this.hint,
    this.canAdvance = true,
    this.blockedReason,
    this.speech,
  });

  final String question;
  final String? hint;

  /// O que a voz diz neste passo; sem isso, a pergunta e a dica. No passo de
  /// conferir, diga o que vai ser gravado ("Animal 4 1 2 7, 432 quilos").
  final String? speech;

  String get spoken => speech ?? [question, ?hint].join('. ');
  final WidgetBuilder builder;

  /// Falta resposta obrigatória: "Próximo" fica desligado e [blockedReason]
  /// diz o que fazer, em vez de o botão só ficar cinza sem explicação.
  final bool canAdvance;
  final String? blockedReason;
}

/// Formulário em passos: pontos de progresso, pergunta grande, conteúdo e
/// rodapé fixo com "Voltar" à esquerda e "Próximo" à direita. O último passo
/// troca "Próximo" por [finishLabel] — verbo + objeto do que vai acontecer.
///
/// Só a apresentação muda: quem usa monta os passos com o mesmo estado e o
/// mesmo construtor de evento da tela normal (Doc 20 §9).
class GuidedSteps extends StatefulWidget {
  const GuidedSteps({
    super.key,
    required this.title,
    required this.steps,
    required this.finishLabel,
    required this.finishIcon,
    required this.onFinish,
  });

  final String title;
  final List<GuidedStep> steps;
  final String finishLabel;
  final IconData finishIcon;
  final VoidCallback onFinish;

  @override
  State<GuidedSteps> createState() => _GuidedStepsState();
}

class _GuidedStepsState extends State<GuidedSteps> {
  int index = 0;

  void _back() {
    if (index == 0) {
      Navigator.of(context).maybePop();
      return;
    }
    setState(() => index--);
  }

  void _next() {
    if (index == widget.steps.length - 1) {
      widget.onFinish();
      return;
    }
    setState(() => index++);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final step = widget.steps[index.clamp(0, widget.steps.length - 1)];
    final last = index == widget.steps.length - 1;
    final total = widget.steps.length;
    // Tela baixa ou letra grande: a pergunta rola junto, senão ela e o rodapé
    // comem o espaço das figuras.
    final short =
        MediaQuery.sizeOf(context).height /
            MediaQuery.textScalerOf(context).scale(1) <
        640;
    final low = NumberPad.isLowScreen(context);
    final tight = isShortScreen(context);
    final blocked = step.canAdvance ? null : step.blockedReason;
    // Mesma largura do conteúdo, para a pergunta começar onde ele começa.
    Widget aligned(Widget child) => GuidedWidth(
      child: SizedBox(width: double.infinity, child: child),
    );
    final question = Padding(
      padding: short
          ? EdgeInsets.zero
          : const EdgeInsets.fromLTRB(
              TaSpace.md,
              TaSpace.md,
              TaSpace.md,
              TaSpace.sm,
            ),
      child: aligned(
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ReadAloud(
              text: step.question,
              child: Text(
                step.question,
                style: t.displayMedium!.copyWith(fontSize: 32),
              ),
            ),
            if (step.hint != null) ...[
              const SizedBox(height: TaSpace.xs),
              ReadAloud(
                text: step.hint!,
                child: Text(
                  step.hint!,
                  style: t.bodyLarge!.copyWith(color: TaColors.inkSoft),
                ),
              ),
            ],
          ],
        ),
      ),
    );
    return PopScope(
      // Voltar do aparelho volta uma pergunta, não abandona o formulário.
      canPop: index == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: AutoSpeak(
        text: step.spoken,
        child: Scaffold(
          appBar: guidedAppBar(
            context,
            title: widget.title,
            speech: step.spoken,
            onBack: _back,
          ),
          body: SafeArea(
            top: false,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // Tela curta: a altura das bolinhas vale mais no teclado.
                if (!low)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(
                      TaSpace.md,
                      TaSpace.md,
                      TaSpace.md,
                      0,
                    ),
                    child: aligned(
                      Semantics(
                        label: 'Passo ${index + 1} de $total',
                        excludeSemantics: true,
                        child: Row(
                          children: [
                            for (var i = 0; i < total; i++) ...[
                              if (i > 0) const SizedBox(width: TaSpace.sm),
                              Container(
                                width: 18,
                                height: 18,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: i == index
                                      ? TaColors.tagYellow
                                      : (i < index ? TaColors.inkSoft : null),
                                  border: Border.all(
                                    color: i == index
                                        ? TaColors.tagYellow
                                        : TaColors.edge,
                                    width: 3,
                                  ),
                                ),
                              ),
                            ],
                            const SizedBox(width: TaSpace.md),
                            Flexible(
                              child: Text(
                                'Passo ${index + 1} de $total',
                                style: t.bodyMedium!.copyWith(
                                  color: TaColors.inkSoft,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                if (!short) question,
                Expanded(
                  child: ListView(
                    key: ValueKey('guided-step-$index'),
                    padding: EdgeInsets.all(tight ? TaSpace.sm : TaSpace.md),
                    children: [
                      // Uma coluna só, com chave no passo: girar o tablet muda
                      // onde a pergunta fica sem apagar o que foi digitado.
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (short) ...[
                            question,
                            SizedBox(height: tight ? TaSpace.sm : TaSpace.md),
                          ],
                          GuidedWidth(
                            key: const ValueKey('guided-step-body'),
                            child: ReadAloud.rest(child: step.builder(context)),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                GuidedFooter(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (!tight && blocked != null) ...[
                        Text(
                          blocked,
                          textAlign: TextAlign.center,
                          style: t.bodyMedium!.copyWith(
                            color: TaColors.inkSoft,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: TaSpace.sm),
                      ],
                      Row(
                        children: [
                          Expanded(
                            child: GuidedFootButton(
                              key: const ValueKey('guided-back'),
                              onPressed: _back,
                              icon: Icons.arrow_back,
                              label: 'Voltar',
                            ),
                          ),
                          const SizedBox(width: TaSpace.md),
                          if (tight && blocked != null) ...[
                            Expanded(
                              flex: 2,
                              child: Text(
                                blocked,
                                textAlign: TextAlign.center,
                                maxLines: 3,
                                style: t.bodyMedium!.copyWith(
                                  color: TaColors.inkSoft,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            const SizedBox(width: TaSpace.md),
                          ],
                          Expanded(
                            flex: 2,
                            child: FilledButton.icon(
                              key: const ValueKey('guided-next'),
                              style: FilledButton.styleFrom(
                                minimumSize: Size(0, low ? 64 : 88),
                              ),
                              onPressed: step.canAdvance ? _next : null,
                              icon: Icon(
                                last ? widget.finishIcon : Icons.arrow_forward,
                              ),
                              label: Text(
                                last ? widget.finishLabel : 'Próximo',
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Confirmação em tela fixa depois de registrar. Diz onde o registro está
/// ("guardado no aparelho") e prepara o próximo — fluxo de brete é fila.
class GuidedDoneScreen extends StatelessWidget {
  const GuidedDoneScreen({
    super.key,
    required this.title,
    required this.message,
    required this.againLabel,
    required this.againIcon,
    required this.onAgain,
    this.picture,
    this.waitsToSend = true,
    this.alarm = false,
  });

  final String title;
  final String message;

  /// Falso para o que o servidor já aceitou (senha, nome, telefone): não há
  /// registro guardado no aparelho esperando envio.
  final bool waitsToSend;

  /// Tela avermelhada: o que foi gravado tem um alerta (carência).
  final bool alarm;

  /// O que foi gravado, em figura (o brinco do animal, o produto).
  final Widget? picture;
  final String againLabel;
  final IconData againIcon;
  final VoidCallback onAgain;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    // Com brinco e aviso em cima, o "certo" encolhe: o "Pronto!" e o "Guardado
    // no aparelho" têm de aparecer sem rolar.
    final height = NumberPad.usableHeight(context);
    final seal = picture == null || (!alarm && height >= 760)
        ? 168.0
        : (alarm || height < 700 ? 88.0 : 128.0);
    return AutoSpeak(
      text: '$title. $message',
      child: Scaffold(
        backgroundColor: alarm ? TaColors.clayBg : null,
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(TaSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(
                  child: Center(
                    child: SingleChildScrollView(
                      child: GuidedWidth(
                        child: GuidedSplit(
                          lead: [
                            Column(
                              children: [
                                if (picture != null) ...[
                                  picture!,
                                  const SizedBox(height: TaSpace.md),
                                ],
                                Container(
                                  width: seal,
                                  height: seal,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: TaColors.sageBg,
                                    border: Border.all(
                                      color: TaColors.sage,
                                      width: 6,
                                    ),
                                  ),
                                  child: Icon(
                                    Icons.check,
                                    size: seal * 2 / 3,
                                    color: TaColors.sage,
                                  ),
                                ),
                              ],
                            ),
                          ],
                          body: [
                            Column(
                              children: [
                                const SizedBox(height: TaSpace.lg),
                                ReadAloud(
                                  text: title,
                                  child: Text(
                                    title,
                                    textAlign: TextAlign.center,
                                    style: t.displayLarge,
                                  ),
                                ),
                                const SizedBox(height: TaSpace.md),
                                if (waitsToSend) ...[
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: TaSpace.md,
                                      vertical: TaSpace.sm,
                                    ),
                                    decoration: BoxDecoration(
                                      color: TaColors.amberBg,
                                      borderRadius: BorderRadius.circular(999),
                                      border: Border.all(
                                        color: TaColors.amber,
                                        width: 2,
                                      ),
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(
                                          Icons.schedule,
                                          color: TaColors.amber,
                                        ),
                                        const SizedBox(width: TaSpace.sm),
                                        Flexible(
                                          child: Text(
                                            'Guardado no aparelho',
                                            style: t.titleMedium!.copyWith(
                                              color: TaColors.amber,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(height: TaSpace.md),
                                ],
                                Text(
                                  message,
                                  textAlign: TextAlign.center,
                                  style: t.bodyLarge!.copyWith(
                                    color: TaColors.inkSoft,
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
                GuidedWidth(
                  child: Row(
                    children: [
                      Expanded(
                        child: GuidedFootButton(
                          key: const ValueKey('guided-done-home'),
                          onPressed: () =>
                              Navigator.of(context)
                                  .popUntil((route) => route.isFirst),
                          icon: Icons.home_outlined,
                          label: 'Início',
                        ),
                      ),
                      const SizedBox(width: TaSpace.md),
                      Expanded(
                        flex: 2,
                        child: FilledButton.icon(
                          key: const ValueKey('guided-done-again'),
                          style: FilledButton.styleFrom(
                            minimumSize: const Size(0, 88),
                          ),
                          onPressed: onAgain,
                          icon: Icon(againIcon),
                          label: Text(againLabel),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
