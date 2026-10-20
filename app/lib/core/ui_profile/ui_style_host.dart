import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

import '../theme/theme.dart';
import 'ui_preferences.dart';
import 'ui_style.dart';

/// Aplica o estilo visual de quem está na sessão ao app inteiro.
///
/// As telas leem `TaColors`/`TaMetrics` direto (sem `BuildContext`), então
/// trocar o tema do MaterialApp não basta: ao mudar o estilo, a árvore inteira
/// é reconstruída no mesmo quadro — inclusive rotas abertas e abas mantidas
/// vivas pelo IndexedStack — sem perder estado nem voltar ao início.
class UiStyleHost extends StatefulWidget {
  const UiStyleHost({
    super.key,
    required this.preferences,
    required this.builder,
  });

  final UiPreferences preferences;
  final Widget Function(BuildContext context, ThemeData theme) builder;

  @override
  State<UiStyleHost> createState() => _UiStyleHostState();
}

class _UiStyleHostState extends State<UiStyleHost> {
  late UiStyle _style;
  late ThemeData _theme;

  @override
  void initState() {
    super.initState();
    _style = widget.preferences.style;
    _style.apply();
    _theme = buildTaTheme(_style);
    widget.preferences.addListener(_follow);
  }

  @override
  void didUpdateWidget(UiStyleHost oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.preferences != widget.preferences) {
      oldWidget.preferences.removeListener(_follow);
      widget.preferences.addListener(_follow);
      _follow();
    }
  }

  void _follow() {
    final next = widget.preferences.style;
    if (next == _style || !mounted) return;
    _style = next;
    next.apply();
    setState(() => _theme = buildTaTheme(next));
    _rebuildEverything();
  }

  void _rebuildEverything() {
    // Marcar sujo durante um build é proibido; nesse caso, no quadro seguinte.
    if (SchedulerBinding.instance.schedulerPhase ==
        SchedulerPhase.persistentCallbacks) {
      SchedulerBinding.instance.addPostFrameCallback((_) => _rebuildEverything());
      return;
    }
    if (!mounted) return;
    void mark(Element element) {
      element.markNeedsBuild();
      element.visitChildren(mark);
    }

    (context as Element).visitChildren(mark);
  }

  @override
  void dispose() {
    widget.preferences.removeListener(_follow);
    // Cores e medidas são globais: quem montar o app de novo começa do Padrão.
    UiStyle.standard.apply();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.builder(context, _theme);
}
