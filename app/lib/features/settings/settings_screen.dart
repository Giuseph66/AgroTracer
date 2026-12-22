import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/sync/sync_service.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/letter_size.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ui_profile_selector.dart';
import '../../core/widgets/ta_icons.dart';
import '../../core/widgets/ui_style_selector.dart';
import '../farm/farm_picker_screen.dart';
import '../onboarding/onboarding_screen.dart';
import '../shortcuts/shortcut_actions.dart';
import '../shortcuts/shortcuts_screen.dart';

/// Ajustes: quem está operando, se a fila está subindo, e o essencial deste
/// aparelho — sem repetir o que já aparece em outras telas.
///
/// No Passo a passo são só cartões-figura; o resto fica em "Mais opções".
class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context) => UiProfileScope.styleOf(context).isGuided
      ? const _GuidedSettings()
      : const _FullSettings();
}

class _GuidedSettings extends StatelessWidget {
  const _GuidedSettings();

  static String _speech(bool shortcuts) =>
      'Ajustes. Som, letra, ${shortcuts ? 'atalhos, ' : ''}'
      'aprender de novo, sair ou mais opções.';

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final t = Theme.of(context).textTheme;

    // Sem nenhum atalho permitido não há o que ligar.
    final shortcuts = allowedShortcuts(services.auth).isNotEmpty;

    return AutoSpeak(
      text: _speech(shortcuts),
      child: SafeArea(
        child: ListenableBuilder(
          listenable: Listenable.merge([services.auth, services.voice]),
          builder: (context, _) {
            final identity = services.auth.identity;
            final sound = services.voice.auto;
            return ListView(
              padding: const EdgeInsets.all(TaSpace.md),
              children: [
                GuidedWidth(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text('Ajustes', style: t.displayMedium),
                      const SizedBox(height: TaSpace.md),
                      Semantics(
                        label:
                            'Quem está usando: ${identity.actorName}, '
                            '${identity.propertyName}',
                        excludeSemantics: true,
                        child: TaCard(
                          child: Row(
                            children: [
                              Icon(Icons.person, size: 64, color: TaColors.ink),
                              const SizedBox(width: TaSpace.md),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'Quem está usando',
                                      style: t.bodySmall,
                                    ),
                                    Text(
                                      identity.actorName,
                                      style: t.titleLarge,
                                    ),
                                    Text(
                                      identity.propertyName,
                                      style: t.bodyLarge,
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: TaSpace.md),
                      EqualHeightGrid(
                        // Letra do sistema grande: uma coluna, para a palavra
                        // não quebrar no meio.
                        columnsFor: (width) {
                          final room =
                              width / MediaQuery.textScalerOf(context).scale(1);
                          return room >= 640 ? 3 : (room >= 300 ? 2 : 1);
                        },
                        children: [
                          if (canSwitchFarm(services.auth))
                            GuidedPicture(
                              key: const ValueKey('settings-farm'),
                              icon: TaIcons.barn,
                              label: 'Trocar fazenda',
                              selected: false,
                              onTap: () => openFarmPicker(context),
                            ),
                          GuidedPicture(
                            key: const ValueKey('settings-sound'),
                            icon: sound ? Icons.volume_up : Icons.volume_off,
                            label: sound ? 'Som ligado' : 'Som desligado',
                            selected: sound,
                            onTap: () => _toggleSound(services.voice),
                          ),
                          GuidedPicture(
                            key: const ValueKey('settings-letter'),
                            icon: Icons.format_size,
                            label: 'Letra',
                            selected: false,
                            onTap: () => _chooseLetter(context),
                          ),
                          if (shortcuts)
                            GuidedPicture(
                              key: const ValueKey('settings-shortcuts'),
                              icon: Icons.bolt,
                              label: 'Atalhos',
                              selected: false,
                              onTap: () => _chooseShortcuts(context),
                            ),
                          GuidedPicture(
                            key: const ValueKey('settings-learn'),
                            icon: Icons.school,
                            label: 'Aprender de novo',
                            selected: false,
                            onTap: () => _learnAgain(context),
                          ),
                          GuidedPicture(
                            key: const ValueKey('settings-logout'),
                            icon: Icons.logout,
                            label: 'Sair',
                            selected: false,
                            onTap: () => _confirmLogout(context),
                          ),
                          GuidedPicture(
                            key: const ValueKey('settings-more'),
                            icon: Icons.more_horiz,
                            label: 'Mais opções',
                            selected: false,
                            onTap: () => Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => const _MoreOptions(),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _MoreOptions extends StatelessWidget {
  const _MoreOptions();

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: guidedAppBar(
      context,
      title: 'Mais opções',
      speech: 'Mais opções. Estilo da tela e dados do aparelho.',
    ),
    body: const _FullSettings(pushed: true),
  );
}

Future<void> _toggleSound(Voice voice) async {
  final on = !voice.auto;
  await voice.setAuto(on);
  if (on) await voice.speak('Som ligado.');
}

void _chooseLetter(BuildContext context) => Navigator.of(context).push(
  MaterialPageRoute(
    builder: (_) => const GuidedPage(
      title: 'Letra',
      question: 'Qual letra é boa?',
      speech: 'Toque na letra que você lê melhor.',
      children: [LetterSizePicker()],
    ),
  ),
);

void _chooseShortcuts(BuildContext context) => Navigator.of(
  context,
).push(MaterialPageRoute(builder: (_) => const ShortcutSettingsScreen()));

void _learnAgain(BuildContext context) => Navigator.of(context).push(
  MaterialPageRoute(
    builder: (context) =>
        OnboardingScreen(onDone: () => Navigator.of(context).pop()),
  ),
);

/// Única porta de saída da conta: toda entrada passa pelo aviso de pendências.
void _confirmLogout(BuildContext context) => Navigator.of(
  context,
).push(MaterialPageRoute(builder: (_) => const _LogoutScreen()));

class _LogoutScreen extends StatefulWidget {
  const _LogoutScreen();

  @override
  State<_LogoutScreen> createState() => _LogoutScreenState();
}

class _LogoutScreenState extends State<_LogoutScreen> {
  /// Segunda confirmação, só para quem tem registro ainda não enviado.
  bool _insisted = false;

  Future<void> _logout() async {
    final services = Services.of(context);
    // AuthGate só troca a rota inicial: as empilhadas saem antes.
    Navigator.of(context).popUntil((route) => route.isFirst);
    await services.logout();
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final t = Theme.of(context).textTheme;

    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) {
        final outbox = services.outbox;
        // Só os de quem está saindo; os de outra pessoa já esperam por ela.
        final count = outbox.pendingCount - outbox.heldForOthersCount;
        final records = count == 1 ? '1 registro' : '$count registros';
        final second = count > 0 && _insisted;
        final suspended = services.auth.suspended;
        final question = count == 0
            ? 'Quer sair?'
            : second
            ? 'Sair mesmo assim?'
            : suspended
            ? 'Melhor não sair'
            : 'Espere a internet';
        final message = count == 0
            ? suspended
                  ? 'Com o acesso parado, não dá para entrar de novo agora.'
                  : 'Outra pessoa pode entrar depois.'
            : second
            ? '$records só ${count == 1 ? 'sobe' : 'sobem'} quando você '
                  'entrar de novo.'
            : count == 1
            ? '1 registro seu ainda não foi enviado.'
            : '$count registros seus ainda não foram enviados.';

        final leave = Expanded(
          child: OutlinedButton(
            key: const ValueKey('logout-confirm'),
            style: OutlinedButton.styleFrom(
              minimumSize: const Size(0, 88),
              foregroundColor: TaColors.clay,
            ),
            onPressed: count > 0 && !_insisted
                ? () => setState(() => _insisted = true)
                : _logout,
            child: Text(
              second ? 'Sair e deixar guardado' : 'Sair',
              textAlign: TextAlign.center,
            ),
          ),
        );
        final stay = Expanded(
          child: FilledButton(
            key: const ValueKey('logout-stay'),
            style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
            onPressed: () => Navigator.of(context).pop(),
            child: Text(
              count == 0 ? 'Ficar' : 'Esperar',
              textAlign: TextAlign.center,
            ),
          ),
        );

        return GuidedPage(
          title: 'Sair',
          question: question,
          speech: '$question. $message',
          // Na segunda confirmação os botões trocam de lado: um toque duplo
          // em "Sair" cai em "Esperar".
          footer: Row(
            children: [
              second ? stay : leave,
              const SizedBox(width: TaSpace.md),
              second ? leave : stay,
            ],
          ),
          children: [
            Icon(
              count == 0 ? Icons.logout : Icons.cloud_upload_outlined,
              size: 120,
              color: count == 0 ? TaColors.ink : TaColors.clay,
            ),
            if (count > 0)
              Text(
                '$count',
                textAlign: TextAlign.center,
                style: t.displayLarge!.copyWith(fontSize: 72),
              ),
            Text(message, textAlign: TextAlign.center, style: t.titleLarge),
          ],
        );
      },
    );
  }
}

class _FullSettings extends StatelessWidget {
  const _FullSettings({this.pushed = false});

  /// Aberta por "Mais opções": Som, Aprender e Sair já estão na tela de trás.
  final bool pushed;

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final t = Theme.of(context).textTheme;

    return SafeArea(
      child: ListenableBuilder(
        listenable: Listenable.merge([
          services.sync,
          services.auth,
          services.voice,
        ]),
        builder: (context, _) {
          final sync = services.sync;
          final auth = services.auth;
          final identity = auth.identity;

          return ListView(
            padding: centeredPadding(context, GuidedWidth.max),
            children: [
              Text('Ajustes', style: t.displayMedium),
              const SizedBox(height: TaSpace.lg),

              // Quem está operando + trocar de conta, sempre visível e no
              // topo: é a pergunta mais comum num aparelho compartilhado.
              TaCard(
                child: Row(
                  children: [
                    _Avatar(name: identity.actorName),
                    const SizedBox(width: TaSpace.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(identity.actorName, style: t.titleMedium),
                          Text(
                            identity.propertyName,
                            style: t.bodySmall,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () => _confirmLogout(context),
                      icon: const Icon(Icons.swap_horiz),
                      tooltip: 'Trocar de conta',
                      color: TaColors.clay,
                    ),
                  ],
                ),
              ),

              if (canSwitchFarm(auth)) ...[
                const SizedBox(height: TaSpace.md),
                const FarmButton(),
              ],

              if (!pushed) ...[
                const SizedBox(height: TaSpace.md),
                TaCard(
                  padding: EdgeInsets.zero,
                  child: Material(
                    type: MaterialType.transparency,
                    child: Column(
                      children: [
                        SwitchListTile(
                          key: const ValueKey('settings-sound'),
                          secondary: const Icon(Icons.volume_up),
                          title: const Text('Som'),
                          subtitle: const Text('Ler as telas em voz alta'),
                          value: services.voice.auto,
                          onChanged: (_) => _toggleSound(services.voice),
                        ),
                        const Divider(height: 1),
                        ListTile(
                          key: const ValueKey('settings-letter'),
                          minTileHeight: TaMetrics.tap,
                          leading: const Icon(Icons.format_size),
                          title: const Text('Letra'),
                          trailing: const Icon(Icons.chevron_right),
                          onTap: () => _chooseLetter(context),
                        ),
                        const Divider(height: 1),
                        if (allowedShortcuts(auth).isNotEmpty) ...[
                          ListTile(
                            key: const ValueKey('settings-shortcuts'),
                            minTileHeight: TaMetrics.tap,
                            leading: const Icon(Icons.bolt),
                            title: const Text('Atalhos'),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: () => _chooseShortcuts(context),
                          ),
                          const Divider(height: 1),
                        ],
                        ListTile(
                          key: const ValueKey('settings-learn'),
                          minTileHeight: TaMetrics.tap,
                          leading: const Icon(Icons.school_outlined),
                          title: const Text('Aprender de novo'),
                          trailing: const Icon(Icons.chevron_right),
                          onTap: () => _learnAgain(context),
                        ),
                      ],
                    ),
                  ),
                ),
              ],

              // Logo abaixo de quem está usando: num aparelho compartilhado,
              // é a segunda coisa que a pessoa ajusta ao pegar o celular.
              const SizedBox(height: TaSpace.lg),
              const UiStyleSelector(),
              // Perfil organiza o Início do curral; o do motorista é um só.
              if (!auth.onlyDrives) ...[
                const SizedBox(height: TaSpace.lg),
                const UiProfileSelector(),
              ],
              const SizedBox(height: TaSpace.md),

              if (auth.can('users.manage')) ...[
                const SizedBox(height: TaSpace.md),
                Text(
                  'Pessoas, aparelhos e fazendas: no site.',
                  style: t.bodyMedium,
                ),
              ],

              const SizedBox(height: TaSpace.md),

              // Conexão em uma linha: estado + quando sincronizou pela última
              // vez. Detalhe técnico só aparece se houver erro para explicar.
              TaCard(
                onTap: () {
                  services.sync.sync();
                  services.herd.refresh();
                },
                child: Row(
                  children: [
                    _ConnectivityDot(state: sync.connectivity),
                    const SizedBox(width: TaSpace.sm),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            auth.suspended
                                ? 'Acesso parado'
                                : _connectivityLabel(sync.connectivity),
                            style: t.bodyMedium!.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          Text(
                            sync.lastSyncAt == null
                                ? 'ainda não enviou'
                                : 'último envio às '
                                      '${hourFmt.format(sync.lastSyncAt!)}',
                            style: t.bodySmall,
                          ),
                        ],
                      ),
                    ),
                    Icon(Icons.sync, color: TaColors.inkSoft, size: 20),
                  ],
                ),
              ),

              if (sync.lastError != null && !auth.suspended) ...[
                const SizedBox(height: TaSpace.sm),
                Container(
                  padding: const EdgeInsets.all(TaSpace.sm),
                  decoration: BoxDecoration(
                    color: TaColors.clayBg,
                    borderRadius: BorderRadius.circular(TaRadius.sm),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline, size: 16, color: TaColors.clay),
                      const SizedBox(width: TaSpace.xs),
                      Expanded(
                        child: Text(
                          sync.lastError!,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: t.bodySmall!.copyWith(color: TaColors.clay),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              const SizedBox(height: TaSpace.lg),
              const SectionLabel('Este aparelho'),
              const SizedBox(height: TaSpace.sm),
              TaCard(
                padding: const EdgeInsets.symmetric(horizontal: TaSpace.md),
                child: Column(
                  children: [
                    _row(context, 'Dispositivo', _short(identity.deviceId)),
                    const Divider(),
                    _row(
                      context,
                      'App · Servidor',
                      '${identity.appVersion} · ${_host(apiBaseUrl)}',
                    ),
                  ],
                ),
              ),

              const SizedBox(height: TaSpace.xl),
              Center(
                child: TextButton.icon(
                  onPressed: () => _confirmLogout(context),
                  icon: const Icon(Icons.logout, size: 18),
                  label: const Text('Sair e trocar de conta'),
                  style: TextButton.styleFrom(foregroundColor: TaColors.clay),
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  Widget _row(BuildContext context, String label, String value) {
    final t = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        children: [
          Expanded(child: Text(label, style: t.bodyMedium)),
          Flexible(
            child: Text(
              value,
              style: t.labelSmall,
              textAlign: TextAlign.right,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
  }

  String _connectivityLabel(ConnectivityState s) => switch (s) {
    ConnectivityState.online => 'Conectado',
    ConnectivityState.syncing => 'Enviando registros',
    ConnectivityState.offline => 'Sem conexão',
  };

  String _short(String id) => id.length <= 8 ? id : '${id.substring(0, 8)}…';

  String _host(String url) {
    final uri = Uri.tryParse(url);
    return uri != null && uri.host.isNotEmpty ? uri.host : url;
  }
}

class _Avatar extends StatelessWidget {
  const _Avatar({required this.name});
  final String name;

  @override
  Widget build(BuildContext context) {
    final initial = name.trim().isEmpty ? '?' : name.trim()[0].toUpperCase();
    return Container(
      width: 44,
      height: 44,
      decoration: BoxDecoration(
        color: TaColors.tagYellow,
        shape: BoxShape.circle,
      ),
      alignment: Alignment.center,
      child: Text(
        initial,
        style: TextStyle(
          fontWeight: FontWeight.w900,
          fontSize: 18,
          color: TaColors.stamp,
        ),
      ),
    );
  }
}

class _ConnectivityDot extends StatelessWidget {
  const _ConnectivityDot({required this.state});
  final ConnectivityState state;

  @override
  Widget build(BuildContext context) {
    final color = switch (state) {
      ConnectivityState.online => TaColors.sage,
      ConnectivityState.syncing => TaColors.sky,
      ConnectivityState.offline => TaColors.tagYellowDeep,
    };
    return Container(
      width: 10,
      height: 10,
      decoration: BoxDecoration(color: color, shape: BoxShape.circle),
    );
  }
}
