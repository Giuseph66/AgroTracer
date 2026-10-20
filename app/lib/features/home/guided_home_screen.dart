import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/sync/sync_service.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/shell_tabs.dart';
import '../../core/ui_profile/ui_action.dart';
import '../../core/ui_profile/ui_profile.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/task_status_card.dart';
import 'home_actions.dart';

/// Quantos botões gigantes cabem no Início do Passo a passo. O resto vai para
/// "Mais coisas": pouca escolha por tela é o que faz o estilo funcionar para
/// quem tem pouca prática com celular.
const guidedHomeLimit = 3;

/// Início do estilo Passo a passo: estado de envio, uma pergunta e até três
/// botões gigantes. Mesmas ações e mesma ordem do perfil (Doc 20 §7), já
/// filtradas pela sessão — o estilo só muda quantas aparecem de uma vez.
class GuidedHomeScreen extends StatelessWidget {
  const GuidedHomeScreen({super.key});

  static String _greeting(DateTime now) =>
      now.hour < 12 ? 'Bom dia' : (now.hour < 18 ? 'Boa tarde' : 'Boa noite');

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final profile = UiProfileScope.profileOf(context);
    final t = Theme.of(context).textTheme;

    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) => ListenableBuilder(
        listenable: Listenable.merge([services.herd, services.sync]),
        builder: (context, _) {
          final pending = services.outbox.pendingCount;
          final conflicts = services.outbox.conflictCount;
          final actions = homeActionsFor(homeActionCatalog, profile, services.auth);
          final first = actions.take(guidedHomeLimit).toList();
          final rest = actions.skip(guidedHomeLimit).toList();

          return SafeArea(
            child: ListView(
              padding: const EdgeInsets.all(TaSpace.md),
              children: [
                TaskStatusCard(
                  pending: pending,
                  conflicts: conflicts,
                  online: services.sync.connectivity != ConnectivityState.offline,
                  onSend: services.sync.sync,
                  onResolve: () => ShellTabs.maybeOf(context)?.select(ShellTab.pending),
                ),
                const SizedBox(height: TaSpace.lg),
                Text(
                  '${_greeting(DateTime.now())}, ${services.auth.identity.actorName}.',
                  style: t.displayMedium,
                ),
                const SizedBox(height: TaSpace.xs),
                Text(
                  'O que você quer fazer?',
                  style: t.titleLarge!.copyWith(color: TaColors.inkSoft),
                ),
                const SizedBox(height: TaSpace.lg),
                if (first.isEmpty)
                  Text(
                    'Sua conta não tem ações de campo liberadas. Se precisar '
                    'registrar algo, peça acesso ao administrador da fazenda.',
                    style: t.bodyLarge,
                  ),
                for (var i = 0; i < first.length; i++) ...[
                  GuidedBigButton(
                    key: ValueKey('home-action-${first[i].id}'),
                    icon: first[i].icon,
                    label: first[i].labelFor(profile),
                    // As duas primeiras são as mais frequentes do perfil.
                    primary: i < 2,
                    minHeight: i < 2 ? 128 : 112,
                    badgeCount: first[i].tab == ShellTab.pending ? conflicts : 0,
                    onTap: () => openUiAction(context, first[i], profile),
                  ),
                  const SizedBox(height: TaSpace.md),
                ],
                GuidedRow(
                  key: const ValueKey('guided-more'),
                  icon: Icons.more_horiz,
                  label: 'Mais coisas',
                  detail: rest.isEmpty ? 'Pendências e ajustes' : null,
                  onTap: () {
                    final tabs = ShellTabs.maybeOf(context);
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => GuidedMoreScreen(actions: rest, tabs: tabs),
                      ),
                    );
                  },
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// "Mais coisas": o resto das ações do perfil, uma por linha grande, mais
/// Pendências e Ajustes — que no Passo a passo não têm barra inferior.
class GuidedMoreScreen extends StatelessWidget {
  const GuidedMoreScreen({super.key, required this.actions, required this.tabs});

  final List<UiAction> actions;

  /// Abas do shell capturadas no Início: esta rota fica fora delas.
  final ShellTabs? tabs;

  @override
  Widget build(BuildContext context) {
    final profile = UiProfileScope.profileOf(context);
    final t = Theme.of(context).textTheme;
    final hasPending = actions.any((a) => a.tab == ShellTab.pending);

    void openTab(ShellTab tab) {
      Navigator.of(context).pop();
      tabs?.select(tab);
    }

    void open(UiAction action) {
      if (action.tab != null) {
        openTab(action.tab!);
        return;
      }
      Navigator.of(context).pushReplacement(
        MaterialPageRoute(builder: (_) => action.screen!(context, profile)),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('Mais coisas'),
        backgroundColor: TaColors.pasture,
        foregroundColor: TaColors.paperInk,
      ),
      body: SafeArea(
        top: false,
        child: ListView(
          padding: const EdgeInsets.all(TaSpace.md),
          children: [
            Text('Escolha o que fazer', style: t.displayMedium!.copyWith(fontSize: 32)),
            const SizedBox(height: TaSpace.md),
            for (final action in actions) ...[
              GuidedRow(
                key: ValueKey('more-action-${action.id}'),
                icon: action.icon,
                label: action.labelFor(profile),
                onTap: () => open(action),
              ),
              const SizedBox(height: TaSpace.md),
            ],
            if (!hasPending) ...[
              GuidedRow(
                key: const ValueKey('more-action-pending'),
                icon: Icons.pending_actions_outlined,
                label: 'Pendências',
                detail: 'O que falta enviar',
                onTap: () => openTab(ShellTab.pending),
              ),
              const SizedBox(height: TaSpace.md),
            ],
            GuidedRow(
              key: const ValueKey('more-action-settings'),
              icon: Icons.text_fields,
              label: 'Ajustes',
              detail: 'Estilo da tela, conta e aparelho',
              onTap: () => openTab(ShellTab.settings),
            ),
          ],
        ),
      ),
    );
  }
}

/// Abre uma ação do catálogo: troca de aba do shell ou empilha a tela dela.
void openUiAction(BuildContext context, UiAction action, UiProfile profile) {
  if (action.tab != null) {
    ShellTabs.maybeOf(context)?.select(action.tab!);
    return;
  }
  final page = action.screen!(context, profile);
  Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));
}
