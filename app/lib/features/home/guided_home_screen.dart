import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/sync/sync_service.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/shell_tabs.dart';
import '../../core/ui_profile/ui_action.dart';
import '../../core/ui_profile/ui_profile.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/task_status_card.dart';
import '../farm/farm_picker_screen.dart';
import 'home_actions.dart';

/// Quantas figuras cabem no Início do Passo a passo sem rolar um telefone
/// comum. Quem lê pouco escolhe pela figura, e figura escondida atrás de "Mais
/// coisas" não existe; o que passa disso é o menos usado do perfil.
const guidedHomeLimit = 6;

/// Início do estilo Passo a passo: estado de envio, uma pergunta e as tarefas
/// em figuras grandes. Mesmas ações e mesma ordem do perfil (Doc 20 §7), já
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
        listenable: Listenable.merge([
          services.herd,
          services.sync,
          services.auth,
        ]),
        builder: (context, _) {
          final pending = services.outbox.pendingCount;
          final conflicts = services.outbox.conflictCount;
          final all = homeActions(
            profile,
            services.auth,
            UiProfileScope.of(context),
          );
          // Os atalhos têm linha própria: não tomam o lugar de nenhuma das
          // figuras nem se escondem em "Mais coisas".
          final shortcuts = all
              .where((a) => a.id == shortcutsActionId)
              .firstOrNull;
          final actions = all.where((a) => a != shortcuts).toList();
          final first = actions.take(guidedHomeLimit).toList();
          final rest = actions.skip(guidedHomeLimit).toList();

          void openMore() {
            final tabs = ShellTabs.maybeOf(context);
            Navigator.of(context).push(
              MaterialPageRoute(
                builder: (_) => GuidedMoreScreen(actions: rest, tabs: tabs),
              ),
            );
          }

          final name = services.auth.identity.actorName.split(' ').first;
          final hello = _greeting(DateTime.now());
          final greeting = name.isEmpty ? '$hello.' : '$hello, $name.';
          return AutoSpeak(
            text:
                '$greeting O que você quer fazer? '
                '${[...first, ?shortcuts].map((a) => a.shortLabel).join('. ')}.',
            child: SafeArea(
              child: ListView(
                padding: const EdgeInsets.all(TaSpace.md),
                children: [
                  GuidedWidth(
                    child: GuidedSplit(
                      leadFlex: 2,
                      bodyFlex: 3,
                      lead: [
                        TaskStatusCard(
                          pending: pending,
                          conflicts: conflicts,
                          online:
                              services.sync.connectivity !=
                              ConnectivityState.offline,
                          suspended: services.auth.suspended,
                          onSend: services.sync.sync,
                          onResolve: () => ShellTabs.maybeOf(
                            context,
                          )?.select(ShellTab.pending),
                        ),
                        const SizedBox(height: TaSpace.md),
                        if (canSwitchFarm(services.auth)) ...[
                          const FarmButton(),
                          const SizedBox(height: TaSpace.md),
                        ],
                        Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    greeting,
                                    style: t.titleMedium!.copyWith(
                                      color: TaColors.inkSoft,
                                    ),
                                  ),
                                  Text(
                                    'O que você quer fazer?',
                                    style: t.titleLarge!.copyWith(
                                      fontSize: 24,
                                      height: 1.15,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: TaSpace.sm),
                            const ListenButton(null, onDark: false),
                          ],
                        ),
                        const SizedBox(height: TaSpace.md),
                      ],
                      body: [
                        if (first.isEmpty)
                          Text(
                            'Sua conta não tem ações de campo liberadas. Se precisar '
                            'registrar algo, peça acesso ao administrador da fazenda.',
                            style: t.bodyLarge,
                          ),
                        EqualHeightGrid(
                          // Seis figuras em três colunas: duas linhas cheias.
                          columnsFor: (width) => GuidedBigButton.columnsFor(
                            context,
                            width,
                          ).clamp(1, 3),
                          spacing: 12,
                          children: [
                            for (final (i, action) in first.indexed)
                              GuidedBigButton(
                                key: ValueKey('home-action-${action.id}'),
                                icon: action.icon,
                                label: action.shortLabel,
                                // As duas primeiras são as mais frequentes do perfil.
                                primary: i < 2,
                                badgeCount: action.tab == ShellTab.pending
                                    ? conflicts
                                    : 0,
                                onTap: () =>
                                    openUiAction(context, action, profile),
                              ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        // Os atalhos dividem a linha de "Mais coisas": nada do
                        // Início muda de lugar nem some para baixo da tela.
                        if (shortcuts != null)
                          EqualHeightGrid(
                            columnsFor: (width) =>
                                (width /
                                        MediaQuery.textScalerOf(
                                          context,
                                        ).scale(150))
                                    .floor()
                                    .clamp(1, 2),
                            spacing: 12,
                            children: [
                              GuidedFootButton(
                                key: const ValueKey('home-action-shortcuts'),
                                icon: shortcuts.icon,
                                label: shortcuts.shortLabel,
                                onPressed: () =>
                                    openUiAction(context, shortcuts, profile),
                              ),
                              GuidedFootButton(
                                key: const ValueKey('guided-more'),
                                icon: Icons.more_horiz,
                                label: 'Mais coisas',
                                onPressed: openMore,
                              ),
                            ],
                          )
                        else
                          GuidedRow(
                            key: const ValueKey('guided-more'),
                            icon: Icons.more_horiz,
                            label: 'Mais coisas',
                            detail: rest.isEmpty
                                ? 'Pendências e ajustes'
                                : null,
                            onTap: openMore,
                          ),
                      ],
                    ),
                  ),
                ],
              ),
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
  const GuidedMoreScreen({
    super.key,
    required this.actions,
    required this.tabs,
  });

  final List<UiAction> actions;

  /// Abas do shell capturadas no Início: esta rota fica fora delas.
  final ShellTabs? tabs;

  @override
  Widget build(BuildContext context) {
    final profile = UiProfileScope.profileOf(context);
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
        MaterialPageRoute(
          // As abas vão junto: a tela pode levar a pessoa a Pendências.
          builder: (_) => ShellTabs(
            select: tabs?.select ?? (_) {},
            child: Builder(
              builder: (context) => action.screen!(context, profile),
            ),
          ),
        ),
      );
    }

    return GuidedPage(
      title: 'Mais coisas',
      question: 'Escolha o que fazer',
      speech:
          'Escolha o que fazer. '
          '${actions.map((a) => a.shortLabel).join('. ')}. '
          'Pendências. Ajustes.',
      children: [
        for (final action in actions) ...[
          GuidedRow(
            key: ValueKey('more-action-${action.id}'),
            icon: action.icon,
            label: action.shortLabel,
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
          icon: Icons.settings_outlined,
          label: 'Ajustes',
          detail: 'Som, letra e sair',
          onTap: () => openTab(ShellTab.settings),
        ),
      ],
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
