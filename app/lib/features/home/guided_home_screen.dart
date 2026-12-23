import 'package:flutter/material.dart';

import '../../core/widgets/send_status_bar.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/shell_tabs.dart';
import '../../core/ui_profile/ui_action.dart';
import '../../core/ui_profile/ui_profile.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../farm/farm_picker_screen.dart';
import 'announcement_card.dart';
import 'home_actions.dart';

/// Quantas figuras cabem no Início do Passo a passo sem rolar um telefone
/// comum. Quem lê pouco escolhe pela figura, e figura escondida atrás de "Mais
/// coisas" não existe; o que passa disso é o menos usado do perfil.
const guidedHomeLimit = 6;

/// Início do estilo Passo a passo: uma pergunta e as tarefas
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
        listenable: Listenable.merge([services.herd, services.auth]),
        builder: (context, _) {
          final conflicts = services.outbox.conflictCount;
          final all = homeActions(
            profile,
            services.auth,
            UiProfileScope.of(context),
          );
          final actions = all.where((a) => a.id != shortcutsActionId).toList();
          final first = actions.take(guidedHomeLimit).toList();
          final rest = [
            ...actions.skip(guidedHomeLimit),
            ...extraServices(
              profile,
              services.auth,
              UiProfileScope.of(context),
            ),
          ];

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
                '${first.map((a) => a.shortLabel).join('. ')}. Mais coisas.',
            child: SafeArea(
              child: ListView(
                padding: const EdgeInsets.all(TaSpace.md),
                children: [
                  GuidedWidth(
                    child: GuidedSplit(
                      leadFlex: 2,
                      bodyFlex: 3,
                      lead: [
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
                                  ReadAloud(
                                    text: greeting,
                                    child: Text(
                                      greeting,
                                      style: t.titleMedium!.copyWith(
                                        color: TaColors.inkSoft,
                                      ),
                                    ),
                                  ),
                                  ReadAloud(
                                    text: 'O que você quer fazer?',
                                    child: Text(
                                      'O que você quer fazer?',
                                      style: t.titleLarge!.copyWith(
                                        fontSize: 24,
                                        height: 1.15,
                                      ),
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
                        const AnnouncementCard(),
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
                        GuidedRow(
                          key: const ValueKey('guided-more'),
                          icon: Icons.more_horiz,
                          label: 'Mais coisas',
                          detail: rest.isEmpty
                              ? 'Pendências e ajustes'
                              : 'Outros serviços, pendências e ajustes',
                          onTap: openMore,
                        ),
                      ],
                    ),
                  ),
                  const SendStatusBar(),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

/// "Mais coisas": tudo o que não coube no Início, no mesmo lugar e em figuras
/// como as dele. Pendências e Ajustes ficam fixos no pé: no Passo a passo não há
/// barra inferior, e é por aqui que se chega a eles.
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
    final services = actions.where((a) => a.tab != ShellTab.pending).toList();
    final conflicts = Services.of(context).outbox.conflictCount;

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
      question: services.isEmpty ? 'Escolha embaixo' : 'Escolha o que fazer',
      speech:
          '${services.isEmpty ? 'Escolha embaixo' : 'Escolha o que fazer'}. '
          '${services.map((a) => '${a.shortLabel}. ').join()}'
          'Pendências. Ajustes.',
      footer: Row(
        children: [
          Expanded(
            child: Badge(
              isLabelVisible: conflicts > 0,
              backgroundColor: TaColors.clay,
              textColor: TaColors.onClay,
              label: Text('$conflicts'),
              child: SizedBox(
                width: double.infinity,
                child: GuidedFootButton(
                  key: const ValueKey('more-action-pending'),
                  icon: Icons.pending_actions_outlined,
                  label: 'Pendências',
                  onPressed: () => openTab(ShellTab.pending),
                ),
              ),
            ),
          ),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: GuidedFootButton(
              key: const ValueKey('more-action-settings'),
              icon: Icons.settings_outlined,
              label: 'Ajustes',
              onPressed: () => openTab(ShellTab.settings),
            ),
          ),
        ],
      ),
      children: [
        EqualHeightGrid(
          columnsFor: (width) =>
              GuidedBigButton.columnsFor(context, width).clamp(1, 3),
          spacing: 12,
          children: [
            for (final action in services)
              GuidedBigButton(
                key: ValueKey('more-action-${action.id}'),
                icon: action.icon,
                label: action.shortLabel,
                onTap: () => open(action),
              ),
          ],
        ),
        const SendStatusBar(),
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
