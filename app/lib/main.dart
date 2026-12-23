import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'core/auth/auth_session.dart';
import 'core/services.dart';
import 'core/sync/background_send.dart';
import 'core/theme/brand_fonts.dart';
import 'core/theme/tokens.dart';
import 'core/ui_profile/letter_size.dart';
import 'core/ui_profile/shell_tabs.dart';
import 'core/ui_profile/ui_action.dart';
import 'core/ui_profile/ui_profile_config.dart';
import 'core/ui_profile/ui_profile_scope.dart';
import 'core/ui_profile/ui_style_host.dart';
import 'core/widgets/guided.dart';
import 'core/widgets/suspended_banner.dart';
import 'core/widgets/ta_icons.dart';
import 'features/terms/terms_screen.dart';
import 'features/auth/driver_entry.dart';
import 'features/auth/login_screen.dart';
import 'features/auth/new_password_screen.dart';
import 'features/animals/animals_screen.dart';
import 'features/home/driver_home_screen.dart';
import 'features/home/home_actions.dart';
import 'features/home/guided_home_screen.dart';
import 'features/home/home_screen.dart';
import 'features/onboarding/onboarding_screen.dart';
import 'features/opening/opening_gate.dart';
import 'features/read/read_screen.dart';
import 'features/settings/settings_screen.dart';
import 'features/sync/sync_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await initializeDateFormatting('pt_BR');
  unawaited(loadBrandFonts());
  // Sem isto o Android pinta uma tarja cinza atrás da hora nas telas sem AppBar.
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      systemStatusBarContrastEnforced: false,
    ),
  );
  runApp(const SoberanoApp());
}

class SoberanoApp extends StatefulWidget {
  const SoberanoApp({super.key});

  @override
  State<SoberanoApp> createState() => _SoberanoAppState();
}

class _SoberanoAppState extends State<SoberanoApp> {
  late final AppServices services;

  /// Celular deitado esconde metade do teclado, e no bolso ou na luva ele vira
  /// sozinho. Tablet pode ficar como a pessoa quiser.
  void _keepPhoneUpright() {
    if (!mounted) return;
    final view = View.of(context);
    final side = view.physicalSize.shortestSide / view.devicePixelRatio;
    if (side <= 0 || side >= 600) return;
    SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  }

  @override
  void initState() {
    super.initState();
    services = AppServices()..start();
    unawaited(_sendWithAppClosed());
    WidgetsBinding.instance.addPostFrameCallback((_) => _keepPhoneUpright());
  }

  BackgroundSend? _background;

  Future<void> _sendWithAppClosed() async {
    final background = await BackgroundSend.attach(services);
    if (mounted) {
      _background = background;
    } else {
      background?.dispose();
    }
  }

  @override
  void dispose() {
    _background?.dispose();
    services.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Services(
      services: services,
      child: UiProfileScope(
        preferences: services.ui,
        child: UiStyleHost(
          preferences: services.ui,
          builder: (context, theme) => MaterialApp(
            title: 'Soberano',
            debugShowCheckedModeBanner: false,
            // O que é do próprio sistema (copiar e colar, avisos do leitor de
            // tela) também fala português, em qualquer idioma do aparelho.
            locale: const Locale('pt', 'BR'),
            supportedLocales: const [Locale('pt', 'BR')],
            localizationsDelegates: GlobalMaterialLocalizations.delegates,
            theme: theme,
            // A troca de estilo é instantânea: cor e tamanho mudam juntos, sem
            // meio-termo animado entre duas paletas.
            themeAnimationDuration: Duration.zero,
            builder: (context, child) =>
                LetterSizeHost(preferences: services.ui, child: child!),
            home: const OpeningGate(child: AuthGate()),
          ),
        ),
      ),
    );
  }
}

class AuthGate extends StatefulWidget {
  const AuthGate({super.key});

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  AppServices? _services;
  bool _inside = false;

  /// Entrou agora pela porta do motorista: vai direto para a viagem.
  bool _straight = false;
  bool _crossing = false;

  /// A entrada ainda está na tela, com o caminhão saindo dela.
  Timer? _departure;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final services = Services.of(context);
    if (identical(services, _services)) return;
    _services?.auth.removeListener(_follow);
    _services = services..auth.addListener(_follow);
    _inside = services.auth.isAuthenticated;
  }

  @override
  void dispose() {
    _departure?.cancel();
    _services?.auth.removeListener(_follow);
    super.dispose();
  }

  void _follow() {
    final services = _services!;
    final inside = services.auth.isAuthenticated;
    setState(() {
      if (inside == _inside) return;
      _inside = inside;
      // O código de quem trabalha na fazenda também entra por aqui, e segue
      // para o Início de sempre.
      _straight = inside && services.driverDoor && services.auth.onlyDrives;
      _crossing = _straight && !MediaQuery.disableAnimationsOf(context);
      services.driverDoor = false;
      _departure?.cancel();
      _departure = null;
      if (_crossing) {
        _departure = Timer(DriverSign.departure, () {
          setState(() => _departure = null);
        });
      }
    });
  }

  @override
  Widget build(BuildContext context) => Stack(
    fit: StackFit.expand,
    children: [
      _page(_services!.auth),
      if (_crossing && _departure == null)
        TruckCrossing(onDone: () => setState(() => _crossing = false)),
    ],
  );

  Widget _page(AuthSession auth) {
    if (!auth.initialized) {
      return Scaffold(
        backgroundColor: TaColors.pasture,
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Image(
                image: AssetImage('assets/branding/mark.png'),
                width: 96,
                height: 96,
              ),
              SizedBox(height: TaSpace.lg),
              SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(
                  strokeWidth: 2.4,
                  color: TaColors.tagYellow,
                ),
              ),
            ],
          ),
        ),
      );
    }
    if (!auth.isAuthenticated || _departure != null) return const LoginScreen();
    if (auth.mustChangePassword) return const NewPasswordScreen();
    final actorId = auth.identity.actorId;
    return TermsGate(
      key: ValueKey(actorId),
      child: _FirstUseGate(actorId: actorId, skip: _straight),
    );
  }
}

/// Na primeira entrada de cada pessoa, mostra como o app funciona antes do
/// Início; depois disso só reabre por Ajustes.
class _FirstUseGate extends StatefulWidget {
  const _FirstUseGate({required this.actorId, required this.skip});

  final String actorId;

  /// O motorista entra para ver a viagem; aprender fica em Ajustes.
  final bool skip;

  @override
  State<_FirstUseGate> createState() => _FirstUseGateState();
}

class _FirstUseGateState extends State<_FirstUseGate> {
  bool? _done;

  @override
  void initState() {
    super.initState();
    if (widget.skip) {
      _done = true;
      OnboardingScreen.markDone(widget.actorId);
      return;
    }
    OnboardingScreen.isDone(widget.actorId).then((done) {
      if (mounted) setState(() => _done = done);
    });
  }

  @override
  Widget build(BuildContext context) => switch (_done) {
    null => ColoredBox(color: TaColors.pasture),
    false => OnboardingScreen(onDone: () => setState(() => _done = true)),
    true => const AppShell(),
  };
}

/// Navegação de campo: 4 destinos + botão central "Ler" — o gesto mais
/// frequente do curral tem o maior alvo da interface.
///
/// A estrutura é a mesma em todo perfil (Doc 20 §9); mudam os rótulos e o
/// botão central só aparece para quem pode ler brinco.
///
/// No estilo Passo a passo não há barra inferior: tudo parte do Início, e
/// fora dele o botão "Início" fica sempre no alto, no mesmo lugar.
class AppShell extends StatefulWidget {
  const AppShell({super.key});

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  int index = 0;
  int? _generation;

  /// Interface trocada em Ajustes: volta ao Início, onde a mudança aparece.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final generation = UiProfileScope.of(context).generation;
    if (_generation != null && generation != _generation) index = 0;
    _generation = generation;
  }

  /// Motorista tem o Início dele e não tem a aba de animais: o rebanho é
  /// recusado para ele.
  static List<Widget> _screens(bool driving, {required bool guided}) => [
    driving
        ? const DriverHomeScreen()
        : guided
        ? const GuidedHomeScreen()
        : const HomeScreen(),
    driving ? const SizedBox.shrink() : const AnimalsScreen(),
    const SyncScreen(),
    const SettingsScreen(),
  ];

  /// O aviso de cliente parado fica no alto de todas as abas, sem remontá-las.
  Widget _withNotice(BuildContext context, Widget child) {
    final suspended = Services.of(context).auth.suspended;
    return Column(
      children: [
        if (suspended) const SuspendedBanner(),
        Expanded(
          key: const ValueKey('shell-content'),
          child: MediaQuery.removePadding(
            context: context,
            removeTop: suspended,
            child: child,
          ),
        ),
      ],
    );
  }

  void _select(ShellTab tab) => setState(() => index = tab.index);

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Services.of(context).auth,
    builder: (context, _) => UiProfileScope.styleOf(context).isGuided
        ? _buildGuided(context)
        : _buildStandard(context),
  );

  Widget _buildStandard(BuildContext context) {
    final services = Services.of(context);
    final driving = services.auth.onlyDrives;
    final config = UiProfileScope.profileOf(context).config;
    final canRead = readAction.access.allows(services.auth);
    final fab = TaMetrics.fab;

    return ShellTabs(
      select: _select,
      // Só o Início e o aviso de parado têm o alto verde: nas outras abas, hora e bateria brancas
      // sumiam no papel.
      child: AnnotatedRegion<SystemUiOverlayStyle>(
        value:
            (index == ShellTab.home.index || services.auth.suspended
                    ? SystemUiOverlayStyle.light
                    : SystemUiOverlayStyle.dark)
                .copyWith(statusBarColor: Colors.transparent),
        child: Scaffold(
          body: _withNotice(
            context,
            IndexedStack(
              index: index,
              children: _screens(driving, guided: false),
            ),
          ),
          floatingActionButtonLocation:
              FloatingActionButtonLocation.centerDocked,
          floatingActionButton: !canRead
              ? null
              : Semantics(
                  button: true,
                  label: readAction.label,
                  excludeSemantics: true,
                  onTap: _openRead,
                  child: SizedBox(
                    width: fab,
                    height: fab,
                    child: FloatingActionButton(
                      backgroundColor: TaColors.tagYellow,
                      foregroundColor: TaColors.stamp,
                      shape: CircleBorder(
                        side: BorderSide(
                          color: TaColors.tagYellowDeep,
                          width: 2,
                        ),
                      ),
                      onPressed: _openRead,
                      // O botão é redondo e fixo: com letra grande o conteúdo
                      // encolhe em vez de vazar.
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(readAction.icon, size: TaMetrics.navIcon + 4),
                            Text(
                              config.readFabLabel,
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: TaMetrics.navLabel,
                                height: 1.1,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
          bottomNavigationBar: _navBar(
            context,
            driving: driving,
            canRead: canRead,
          ),
        ),
      ),
    );
  }

  Widget _navBar(
    BuildContext context, {
    required bool driving,
    required bool canRead,
  }) {
    final outbox = Services.of(context).outbox;
    final config = UiProfileScope.profileOf(context).config;
    return StreamBuilder<void>(
      stream: outbox.changes,
      builder: (context, _) => BottomAppBar(
        color: TaColors.pasture,
        shape: canRead ? const CircularNotchedRectangle() : null,
        notchMargin: 8,
        height: TaMetrics.navHeight,
        padding: EdgeInsets.zero,
        child: Row(
          children: [
            _navItem(ShellTab.home, Icons.home_outlined, Icons.home, 'Início'),
            if (!driving)
              _navItem(ShellTab.animals, TaIcons.cow, TaIcons.cow, 'Animais'),
            if (canRead) SizedBox(width: TaMetrics.fab), // vão do FAB
            _navItem(
              ShellTab.pending,
              Icons.pending_actions_outlined,
              Icons.pending_actions,
              config.pendingTabLabel,
              badgeCount: outbox.conflictCount,
            ),
            _navItem(
              ShellTab.settings,
              Icons.settings_outlined,
              Icons.settings,
              'Ajustes',
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildGuided(BuildContext context) {
    final home = index == ShellTab.home.index;
    return ShellTabs(
      select: _select,
      child: PopScope(
        // Voltar do aparelho fora do Início leva ao Início, não fecha o app.
        canPop: home,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) _select(ShellTab.home);
        },
        child: Scaffold(
          body: _withNotice(
            context,
            Builder(
              builder: (context) => Column(
                children: [
                  if (!home) GuidedTopBar(onHome: () => _select(ShellTab.home)),
                  Expanded(
                    child: MediaQuery.removePadding(
                      context: context,
                      removeTop: !home,
                      child: IndexedStack(
                        index: index,
                        children: _screens(
                          Services.of(context).auth.onlyDrives,
                          guided: true,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _openRead() => Navigator.of(
    context,
  ).push(MaterialPageRoute(builder: (_) => const ReadScreen()));

  Widget _navItem(
    ShellTab tab,
    IconData icon,
    IconData active,
    String label, {
    int badgeCount = 0,
  }) {
    final selected = index == tab.index;
    return Expanded(
      child: Semantics(
        button: true,
        selected: selected,
        child: InkWell(
          onTap: () => _select(tab),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Badge(
                isLabelVisible: badgeCount > 0,
                backgroundColor: TaColors.clay,
                label: Text('$badgeCount'),
                child: Icon(
                  selected ? active : icon,
                  size: TaMetrics.navIcon,
                  color: selected ? TaColors.tagYellow : TaColors.paperInkSoft,
                ),
              ),
              const SizedBox(height: 2),
              // Encolhe em vez de cortar a palavra ("Sincroni…").
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 2),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    label,
                    maxLines: 1,
                    style: TextStyle(
                      fontSize: TaMetrics.navLabel,
                      fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                      color: selected
                          ? TaColors.tagYellow
                          : TaColors.paperInkSoft,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
