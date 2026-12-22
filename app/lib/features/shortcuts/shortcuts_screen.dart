import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_action.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/widgets/guided.dart';
import 'shortcut_actions.dart';

/// "Atalhos": os serviços que a pessoa ligou, um por linha grande.
class ShortcutsScreen extends StatelessWidget {
  const ShortcutsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final ui = UiProfileScope.of(context);
    final actions = visibleShortcuts(services.auth, ui);

    void open(UiAction action) => Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => action.screen!(context, ui.effective),
      ),
    );

    return GuidedPage(
      title: 'Atalhos',
      question: actions.isEmpty ? 'Nenhum atalho ligado' : 'O que vai fazer?',
      hint: actions.isEmpty ? 'Ligue em Ajustes.' : null,
      speech: actions.isEmpty
          ? 'Nenhum atalho ligado. Ligue em Ajustes.'
          : 'O que vai fazer? ${actions.map((a) => a.label).join('. ')}.',
      children: [
        for (final action in actions) ...[
          GuidedRow(
            key: ValueKey('shortcut-${action.id}'),
            icon: action.icon,
            label: action.label,
            onTap: () => open(action),
          ),
          const SizedBox(height: TaSpace.md),
        ],
      ],
    );
  }
}

/// Liga e desliga cada atalho, aberta por Ajustes. Vale na hora e fica
/// gravado para quem está usando.
class ShortcutSettingsScreen extends StatelessWidget {
  const ShortcutSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final auth = Services.of(context).auth;
    final ui = UiProfileScope.of(context);
    return GuidedPage(
      title: 'Atalhos',
      question: 'Quais você quer?',
      speech: 'Quais atalhos você quer? Toque para ligar ou desligar.',
      children: [
        for (final action in allowedShortcuts(auth)) ...[
          GuidedChoice(
            key: ValueKey('shortcut-toggle-${action.id}'),
            label: action.label,
            detail: ui.shortcutsOff.contains(action.id)
                ? 'Desligado'
                : 'Ligado',
            leading: Icon(action.icon, size: 40, color: TaColors.ink),
            multiple: true,
            selected: !ui.shortcutsOff.contains(action.id),
            onTap: () =>
                ui.setShortcut(action.id, ui.shortcutsOff.contains(action.id)),
          ),
          const SizedBox(height: TaSpace.md),
        ],
      ],
    );
  }
}
