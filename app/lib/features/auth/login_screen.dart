import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/number_pad.dart';
import 'driver_entry.dart';
import 'email_login_form.dart';
import 'login_sunrise.dart';
import 'login_tag.dart';
import 'login_widgets.dart';
import 'no_code_help.dart';
import 'terms_check.dart';

enum _LoginView { code, driver, email, help }

/// Entrada do app. Quem mexe no gado não tem e-mail nem senha: digita o
/// código de 8 números gerado no site, que vale pouco tempo e uma vez.
///
/// As outras visões são estado desta tela, não rotas: o `AuthGate` troca a
/// tela por baixo ao entrar, e uma rota empilhada ficaria cobrindo o app.
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  static const codeLength = 8;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen>
    with SingleTickerProviderStateMixin {
  static const _slide = Duration(milliseconds: 230);

  _LoginView _view = _LoginView.code;
  String _code = '';
  bool _sending = false;

  /// Marcou "Li e concordo"; vale para as três portas.
  bool _agreed = false;
  LoginFailure? _failure;
  LoginFailure? _emailFailure;

  /// Recusas até aqui: cada uma balança o brinco.
  int _refusals = 0;

  /// O brinco já foi pendurado uma vez; trocar de visão não repete a entrada.
  bool _hung = false;

  /// Copiado da sessão só quando ela para: o reteste automático de conexão
  /// liga e desliga `busy`/`error` e faria o recado piscar.
  bool _noNet = false;
  AuthSession? _auth;

  /// O sol do fundo nasce atrás da marca, onde quer que ela esteja.
  final _brandKey = GlobalKey();
  final _signKey = GlobalKey<DriverSignState>();

  /// Cada troca de visão desliza para o lado.
  late final _turn = AnimationController(
    vsync: this,
    duration: _slide,
    value: 1,
  );
  bool _forward = true;
  bool _leaving = false;

  /// A visão atual está saindo para o lado, antes de a outra entrar.
  bool _out = false;

  /// Código do motorista aceito: o caminhão sai da tela.
  bool _departing = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final auth = Services.of(context).auth;
    if (identical(auth, _auth)) return;
    _auth?.removeListener(_followAuth);
    _auth = auth..addListener(_followAuth);
    _noNet = auth.feedbackKind == AuthFeedbackKind.connection;
  }

  void _followAuth() {
    final auth = _auth!;
    if (auth.isAuthenticated && _view == _LoginView.driver && !_departing) {
      setState(() => _departing = true);
    }
    if (auth.busy) return;
    final noNet = auth.feedbackKind == AuthFeedbackKind.connection;
    if (noNet == _noNet) return;
    setState(() {
      _noNet = noNet;
      if (!noNet && _failure == LoginFailure.offline) _failure = null;
    });
  }

  @override
  void dispose() {
    _auth?.removeListener(_followAuth);
    _turn.dispose();
    super.dispose();
  }

  void _type(String value) {
    if (_sending) return;
    setState(() {
      _code = value;
    });
    if (value.length == LoginScreen.codeLength) unawaited(_enter());
  }

  void _agree(bool value) {
    final asked = _failure?.message == termsAsk;
    setState(() {
      _agreed = value;
      if (value && asked) _failure = null;
    });
    // O código já estava inteiro, só faltava marcar.
    if (value && _typing) unawaited(_enter());
  }

  Future<void> _enter() async {
    if (_sending || _code.length != LoginScreen.codeLength) return;
    final services = Services.of(context);
    if (!_agreed) {
      setState(
        () => _failure = const LoginFailure(Icons.check_box_outlined, termsAsk),
      );
      unawaited(services.voice.speak(termsAsk));
      return;
    }
    setState(() {
      _sending = true;
      _failure = null;
    });
    services.driverDoor = _view == _LoginView.driver;
    final ok = await services.pair(_code);
    if (!ok) services.driverDoor = false;
    if (ok) unawaited(services.recordTerms());
    if (ok || !mounted) return;
    final failure = LoginFailure.from(services.auth);
    setState(() {
      _sending = false;
      _code = '';
      _failure = failure;
      if (failure != LoginFailure.offline) _refusals++;
    });
    unawaited(services.voice.speak(failure.message));
    // `pair` desliga o reteste da sessão: religa para o recado de sem
    // internet sair sozinho quando o sinal voltar.
    if (services.auth.feedbackKind == AuthFeedbackKind.connection) {
      unawaited(services.auth.bootstrap());
    }
  }

  /// Duas portas, o mesmo código de 8 números.
  bool get _typing => _view == _LoginView.code || _view == _LoginView.driver;

  /// Voltar: o caminhão do motorista dá ré antes de a tela virar.
  Future<void> _back() async {
    if (_sending || _leaving) return;
    if (_view == _LoginView.driver) {
      _leaving = true;
      await _signKey.currentState?.reverseOut();
      _leaving = false;
      if (!mounted) return;
    }
    _show(_LoginView.code);
  }

  void _show(_LoginView view) {
    if (_sending || _out || view == _view) return;
    if (MediaQuery.disableAnimationsOf(context)) {
      _swap(view);
      return;
    }
    unawaited(_slideTo(view));
  }

  /// A visão atual sai por um lado e a outra chega pelo oposto.
  Future<void> _slideTo(_LoginView view) async {
    setState(() {
      _forward = view != _LoginView.code;
      _out = true;
    });
    await _turn.reverse(from: 1).orCancel.catchError((_) {});
    if (!mounted) return;
    _out = false;
    _swap(view);
    await _turn.forward().orCancel.catchError((_) {});
  }

  void _swap(_LoginView view) => setState(() {
    _view = view;
    _code = '';
    _failure = null;
    _emailFailure = null;
  });

  String get _prompt => switch (_view) {
    _LoginView.code =>
      'Digite o código. São 8 números que a fazenda deu para você.',
    _LoginView.driver =>
      'Motorista, digite o código. São 8 números que a fazenda deu para você.',
    _LoginView.email => 'Digite o e-mail e a senha.',
    _LoginView.help => NoCodeHelp.speech,
  };

  String get _speech => switch (_view) {
    _LoginView.code || _LoginView.driver =>
      _failure?.message ??
          LoginFailure.blocked(_auth)?.message ??
          (_noNet ? '${LoginFailure.offline.message} $_prompt' : _prompt),
    _LoginView.email => _emailFailure?.message ?? _prompt,
    _LoginView.help => _prompt,
  };

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: _view == _LoginView.code,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_back());
      },
      child: AutoSpeak(
        text: LoginFailure.blocked(_auth)?.message ?? _prompt,
        child: Scaffold(
          backgroundColor: TaColors.pasture,
          body: LayoutBuilder(
            builder: (context, body) {
              final safe = MediaQuery.paddingOf(context).vertical;
              final herd =
                  _view == _LoginView.help || body.maxHeight - safe < 700
                  ? 0.0
                  : SunriseBackdrop.herdFor(body.maxWidth);
              return Stack(
                children: [
                  Positioned.fill(
                    child: SunriseBackdrop(
                      brand: _view == _LoginView.help ? null : _brandKey,
                      herd: herd,
                      repaint: _turn,
                    ),
                  ),
                  SafeArea(child: LayoutBuilder(builder: _page)),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _page(BuildContext context, BoxConstraints screen) {
    // Deitado: o brinco de um lado, o teclado do outro.
    final height = screen.maxHeight;
    final wide = _isWide(screen.maxWidth, height);
    final brand = _brandSpot(_spare(height, wide));
    // Celular curto: menos ar, para o recado de recusa caber sem rolar.
    final short = height < 700;
    return Column(
      children: [
        _topBar(brand: _view != _LoginView.help && brand == null, short: short),
        Expanded(
          child: _Sideways(
            motion: _turn,
            // Para a frente a tela anda para a esquerda; a volta, o contrário.
            side: _forward == _out ? -1 : 1,
            child: LayoutBuilder(
              key: ValueKey(_view),
              builder: (context, box) {
                final max = wide ? 1000.0 : 480.0;
                final side = math.max(TaSpace.md, (box.maxWidth - max) / 2);
                return SingleChildScrollView(
                  padding: EdgeInsets.fromLTRB(side, 0, side, TaSpace.sm),
                  child: ConstrainedBox(
                    constraints: BoxConstraints(
                      minHeight: math.max(0, box.maxHeight - TaSpace.sm),
                    ),
                    child: switch (_view) {
                      _LoginView.code || _LoginView.driver => _codeView(
                        wide: wide,
                        brand: brand,
                        width: box.maxWidth,
                        height: height,
                        stretch: box.maxWidth < 600,
                      ),
                      _LoginView.email => _emailView(brand, height),
                      _LoginView.help => const Center(child: NoCodeHelp()),
                    },
                  ),
                );
              },
            ),
          ),
        ),
      ],
    );
  }

  bool _isWide(double width, double height) =>
      _typing && width >= 560 && width > height;

  /// Altura que sobra depois do que a pessoa precisa para entrar.
  double _spare(double height, bool wide) {
    if (_view == _LoginView.email) return height - 824;
    if (wide) return height - 520;
    // Faixa do alto, brinco com recado, teclado (que cresce em 700 e em
    // 850, ver NumberPad), "Entrar" e as duas saídas.
    return height - (height >= 850 ? 790 : (height >= 700 ? 726 : 660));
  }

  /// Altura da marca em linha, com o respiro.
  static const _brandSpace = 72.0;

  /// A marca que vai acima do brinco: empilhada quando sobra altura, em linha
  /// quando sobra pouco, ou nenhuma (fica no alto, ao lado do "Ouvir"). Só
  /// desce se, mesmo com o recado de recusa, tudo continuar sem rolar.
  Widget? _brandSpot(double spare) {
    if (_view == _LoginView.driver) return null;
    if (spare >= 140) {
      return _Brand(
        key: _brandKey,
        stacked: true,
        emblem: math.min(96, spare - _brandSpace),
      );
    }
    return spare >= _brandSpace ? _Brand(key: _brandKey) : null;
  }

  Widget _topBar({required bool brand, required bool short}) {
    final still = MediaQuery.disableAnimationsOf(context);
    final time = still ? Duration.zero : _slide;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        TaSpace.md,
        short ? TaSpace.xs : TaSpace.sm,
        TaSpace.md,
        short ? 0 : TaSpace.xs,
      ),
      child: Row(
        children: [
          // O "Voltar" chega pela esquerda enquanto a marca vai para o meio.
          _Slot(
            time: time,
            from: -1,
            child: _view == _LoginView.code
                ? null
                : Padding(
                    padding: const EdgeInsets.only(right: TaSpace.sm),
                    child: _OnSun(
                      child: LoginLink(
                        key: const ValueKey('login-back'),
                        icon: Icons.arrow_back,
                        label: 'Voltar',
                        onPressed: () => unawaited(_back()),
                      ),
                    ),
                  ),
          ),
          Expanded(
            child: AnimatedAlign(
              duration: time,
              curve: Curves.easeInOutCubic,
              alignment: _view == _LoginView.code
                  ? Alignment.centerLeft
                  : Alignment.center,
              child: brand
                  ? _Brand(key: _brandKey)
                  : const SizedBox(height: 52),
            ),
          ),
          const SizedBox(width: TaSpace.sm),
          _Slot(
            time: time,
            from: 1,
            child: _view != _LoginView.code
                ? null
                : Padding(
                    padding: const EdgeInsets.only(right: TaSpace.xs),
                    child: _OnSun(
                      child: DriverDoor(
                        key: const ValueKey('login-driver'),
                        onPressed: _sending
                            ? null
                            : () => _show(_LoginView.driver),
                      ),
                    ),
                  ),
          ),
          _OnSun(child: ListenButton(_speech)),
        ],
      ),
    );
  }

  /// O alto do brinco: o pedido, ou o recado que tomou o lugar dele.
  Widget _tagHead() {
    final driver = _view == _LoginView.driver;
    final failure =
        _failure ??
        LoginFailure.blocked(_auth) ??
        (_noNet ? LoginFailure.offline : null);
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 40),
      child: Center(
        child: failure == null
            ? Text(
                driver ? 'Código do motorista' : 'Digite o código',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.headlineMedium!.copyWith(
                  color: TaColors.stamp,
                  fontSize: 25,
                ),
              )
            : LoginNotice(
                icon: failure.icon,
                message: failure.message,
                alert: failure != LoginFailure.offline,
                compact: true,
              ),
      ),
    );
  }

  Widget _codeView({
    required bool wide,
    required Widget? brand,
    required double width,
    required double height,
    required bool stretch,
  }) {
    final short = height < 700;
    final driver = _view == _LoginView.driver;
    final entrance = !_hung;
    _hung = true;
    final entered = Column(
      mainAxisAlignment: MainAxisAlignment.center,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _tagHead(),
        const SizedBox(height: TaSpace.sm),
        CodeBoxes(code: _code, length: LoginScreen.codeLength),
      ],
    );
    final tag = driver
        ? DriverSign(key: _signKey, leaving: _departing, child: entered)
        : LoginTag(swing: _refusals, entrance: entrance, child: entered);
    final entry = [
      NumberPad(
        value: _code,
        onChanged: _type,
        maxLength: LoginScreen.codeLength,
      ),
      const SizedBox(height: TaSpace.sm),
      // O código vai sozinho no oitavo número: no lugar do "Entrar" fica o
      // "Li e concordo", e o botão só aparece enquanto envia.
      _sending
          ? const LoginButton(busy: true, onPressed: null)
          : TermsCheck(agreed: _agreed, onChanged: _agree),
    ];
    final help = LoginLink(
      icon: Icons.help_outline,
      label: 'Não tenho código',
      onPressed: _sending ? null : () => _show(_LoginView.help),
    );
    final email = LoginLink(
      icon: Icons.mail_outline,
      label: 'Entrar com e-mail',
      onPressed: _sending ? null : () => _show(_LoginView.email),
    );
    // Lado a lado cabe sem rolar; com a letra muito grande, um embaixo do
    // outro.
    final column = wide ? (width - TaSpace.md) / 2 : width;
    final above = [
      if (brand != null) ...[brand, const SizedBox(height: TaSpace.md)],
    ];
    final links = driver
        ? help
        : column / MediaQuery.textScalerOf(context).scale(1) < 280
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: TaSpace.sm,
            children: [help, email],
          )
        : IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: TaSpace.sm,
              children: [
                Expanded(child: help),
                Expanded(child: email),
              ],
            ),
          );
    // As saídas ficam no pé da tela, por cima do rebanho, com o "Entrar"
    // logo acima e o teclado sobre ele: o que sobra é do brinco.
    if (!wide) {
      final column = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ...above,
          if (stretch)
            Expanded(
              child: SizedBox(height: double.infinity, child: tag),
            )
          else
            tag,
          SizedBox(height: short ? TaSpace.sm : TaSpace.md),
          ...entry,
          const SizedBox(height: TaSpace.sm),
          links,
        ],
      );
      return stretch ? IntrinsicHeight(child: column) : Center(child: column);
    }
    return Row(
      children: [
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ...above,
              tag,
              const SizedBox(height: TaSpace.md),
              links,
            ],
          ),
        ),
        const SizedBox(width: TaSpace.md),
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: entry,
          ),
        ),
      ],
    );
  }

  Widget _emailView(Widget? brand, double height) => Column(
    mainAxisAlignment: MainAxisAlignment.center,
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (brand != null) ...[brand, const SizedBox(height: TaSpace.md)],
      EmailLoginForm(
        agreed: _agreed,
        onAgreed: _agree,
        // O brinco da conta toma a tela, como o do código.
        tagHeight: math.max(0, math.min(560, height - 300)),
        onFailure: (failure) {
          setState(() => _emailFailure = failure);
          if (failure != null) {
            unawaited(Services.of(context).voice.speak(failure.message));
          }
        },
      ),
    ],
  );
}

/// A visão sai andando para um lado; a nova chega pelo outro.
class _Sideways extends StatelessWidget {
  const _Sideways({
    required this.motion,
    required this.side,
    required this.child,
  });

  final Animation<double> motion;

  /// De que lado a visão está quando fora do lugar.
  final double side;
  final Widget child;

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: motion,
    child: child,
    builder: (context, child) {
      final away = 1 - Curves.easeInOutSine.transform(motion.value);
      return Transform.translate(
        offset: Offset(side * MediaQuery.sizeOf(context).width * away, 0),
        child: child,
      );
    },
  );
}

/// Lugar de um botão do alto: ele entra deslizando do lado [from] e sai por
/// onde veio, e o vizinho se acomoda junto.
class _Slot extends StatelessWidget {
  const _Slot({required this.time, required this.from, required this.child});

  final Duration time;
  final double from;
  final Widget? child;

  @override
  Widget build(BuildContext context) => AnimatedSwitcher(
    duration: time,
    switchInCurve: Curves.easeOutCubic,
    switchOutCurve: Curves.easeInCubic,
    transitionBuilder: (child, animation) => SizeTransition(
      sizeFactor: animation,
      axis: Axis.horizontal,
      child: SlideTransition(
        position: Tween(
          begin: Offset(from * 1.4, 0),
          end: Offset.zero,
        ).animate(animation),
        child: child,
      ),
    ),
    child: child ?? const SizedBox.shrink(),
  );
}

/// Fundo escuro dos botões do alto: o sol pode estar bem atrás deles.
class _OnSun extends StatelessWidget {
  const _OnSun({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: TaColors.pasture,
      borderRadius: const BorderRadius.all(TaRadius.rMd),
    ),
    child: child,
  );
}

/// Emblema e nome: em linha no alto, ou empilhados quando há altura.
class _Brand extends StatelessWidget {
  const _Brand({super.key, this.stacked = false, this.emblem = 96});

  final bool stacked;

  /// Altura do emblema quando empilhado.
  final double emblem;

  @override
  Widget build(BuildContext context) {
    final children = [
      Image.asset('assets/branding/simbolo.png', height: stacked ? emblem : 52),
      SizedBox(width: TaSpace.sm, height: TaSpace.sm),
      // O nome é desenho, não texto: mantém a letra da marca.
      Image.asset(
        'assets/branding/nome.png',
        height: stacked ? 26 : 22,
        semanticLabel: 'Soberano',
      ),
    ];
    return FittedBox(
      fit: BoxFit.scaleDown,
      child: stacked
          ? Column(mainAxisSize: MainAxisSize.min, children: children)
          : Row(mainAxisSize: MainAxisSize.min, children: children),
    );
  }
}
