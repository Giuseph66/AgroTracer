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

class _LoginScreenState extends State<LoginScreen> {
  _LoginView _view = _LoginView.code;
  String _code = '';
  bool _sending = false;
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
    super.dispose();
  }

  void _type(String value) {
    if (_sending) return;
    setState(() {
      _code = value;
    });
    if (value.length == LoginScreen.codeLength) unawaited(_enter());
  }

  Future<void> _enter() async {
    if (_sending || _code.length != LoginScreen.codeLength) return;
    final services = Services.of(context);
    setState(() {
      _sending = true;
      _failure = null;
    });
    services.driverDoor = _view == _LoginView.driver;
    final ok = await services.pair(_code);
    if (!ok) services.driverDoor = false;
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

  void _show(_LoginView view) {
    if (_sending) return;
    setState(() {
      _view = view;
      _code = '';
      _failure = null;
      _emailFailure = null;
    });
  }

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
          (_noNet ? '${LoginFailure.offline.message} $_prompt' : _prompt),
    _LoginView.email => _emailFailure?.message ?? _prompt,
    _LoginView.help => _prompt,
  };

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: _view == _LoginView.code,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _show(_LoginView.code);
      },
      child: AutoSpeak(
        text: _prompt,
        child: Scaffold(
          backgroundColor: TaColors.pasture,
          body: LayoutBuilder(
            builder: (context, body) {
              final safe = MediaQuery.paddingOf(context).vertical;
              final herd = _herdSpace(body.maxWidth, body.maxHeight - safe);
              return Stack(
                children: [
                  Positioned.fill(
                    child: SunriseBackdrop(
                      brand: _view == _LoginView.help ? null : _brandKey,
                      herd: herd,
                    ),
                  ),
                  SafeArea(
                    child: Padding(
                      padding: EdgeInsets.only(bottom: herd),
                      child: LayoutBuilder(
                        builder: (context, box) => _page(box, herd),
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _page(BoxConstraints box, double herd) {
    // Tudo se decide pela altura inteira, como faz o NumberPad; a faixa do
    // rebanho sai do que sobra.
    final height = box.maxHeight + herd;
    // Deitado: o brinco de um lado, o teclado do outro.
    final wide = _isWide(box.maxWidth, height);
    final brand = _brandSpot(_spare(height, wide) - herd);
    // Celular curto: menos ar, para o recado de recusa caber sem rolar.
    final short = height < 700;
    return Column(
      children: [
        _topBar(brand: _view != _LoginView.help && brand == null, short: short),
        Expanded(
          child: LayoutBuilder(
            builder: (context, box) => SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(
                TaSpace.md,
                0,
                TaSpace.md,
                TaSpace.sm,
              ),
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  minHeight: math.max(0, box.maxHeight - TaSpace.sm),
                ),
                child: Center(
                  child: ConstrainedBox(
                    constraints: BoxConstraints(maxWidth: wide ? 1000 : 480),
                    child: switch (_view) {
                      _LoginView.code || _LoginView.driver => _codeView(
                        wide: wide,
                        brand: brand,
                        width: box.maxWidth,
                        short: short,
                      ),
                      _LoginView.email => _emailView(brand),
                      _LoginView.help => const NoCodeHelp(),
                    },
                  ),
                ),
              ),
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
    if (_view == _LoginView.email) return height - 620;
    if (wide) return height - 500;
    // Faixa do alto, brinco com recado, teclado (que cresce em 700 e em
    // 850, ver NumberPad), "Entrar" e as duas saídas.
    return height - (height >= 850 ? 790 : (height >= 700 ? 726 : 660));
  }

  /// Altura da marca em linha, com o respiro.
  static const _brandSpace = 72.0;

  /// Faixa do rebanho: a maior que couber sem fazer nada rolar, ou nenhuma.
  double _herdSpace(double width, double height) {
    if (_view == _LoginView.help) return 0;
    final spare = _spare(height, _isWide(width, height));
    final spaces = [SunriseBackdrop.herdFor(width), SunriseBackdrop.leastHerd];
    // Primeiro sem tirar a marca de cima do brinco; depois, só sem rolar.
    for (final least in [_brandSpace, 0.0]) {
      for (final space in spaces) {
        if (spare - space >= least) return space;
      }
    }
    return 0;
  }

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

  Widget _topBar({required bool brand, required bool short}) => Padding(
    padding: EdgeInsets.fromLTRB(
      TaSpace.md,
      short ? TaSpace.xs : TaSpace.sm,
      TaSpace.md,
      short ? 0 : TaSpace.xs,
    ),
    child: Row(
      children: [
        if (_view != _LoginView.code) ...[
          _OnSun(
            child: LoginLink(
              key: const ValueKey('login-back'),
              icon: Icons.arrow_back,
              label: 'Voltar',
              onPressed: () => _show(_LoginView.code),
            ),
          ),
          const SizedBox(width: TaSpace.sm),
        ],
        Expanded(
          child: Align(
            alignment: _view == _LoginView.code
                ? Alignment.centerLeft
                : Alignment.center,
            child: brand ? _Brand(key: _brandKey) : const SizedBox(),
          ),
        ),
        const SizedBox(width: TaSpace.sm),
        if (_view == _LoginView.code) ...[
          _OnSun(
            child: DriverDoor(
              key: const ValueKey('login-driver'),
              onPressed: _sending ? null : () => _show(_LoginView.driver),
            ),
          ),
          const SizedBox(width: TaSpace.xs),
        ],
        _OnSun(child: ListenButton(_speech)),
      ],
    ),
  );

  /// O alto do brinco: o pedido, ou o recado que tomou o lugar dele.
  Widget _tagHead() {
    final driver = _view == _LoginView.driver;
    final failure = _failure ?? (_noNet ? LoginFailure.offline : null);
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
    required bool short,
  }) {
    final driver = _view == _LoginView.driver;
    final entrance = !_hung;
    _hung = true;
    final entered = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _tagHead(),
        const SizedBox(height: TaSpace.sm),
        CodeBoxes(code: _code, length: LoginScreen.codeLength),
      ],
    );
    final tag = driver
        ? DriverSign(child: entered)
        : LoginTag(swing: _refusals, entrance: entrance, child: entered);
    final entry = [
      NumberPad(
        value: _code,
        onChanged: _type,
        maxLength: LoginScreen.codeLength,
      ),
      const SizedBox(height: TaSpace.sm),
      LoginButton(
        busy: _sending,
        onPressed: _code.length == LoginScreen.codeLength ? _enter : null,
      ),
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
    if (!wide) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ...above,
          tag,
          SizedBox(height: short ? TaSpace.sm : TaSpace.md),
          ...entry,
          const SizedBox(height: TaSpace.sm),
          links,
        ],
      );
    }
    return Row(
      children: [
        Expanded(
          child: Column(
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
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: entry,
          ),
        ),
      ],
    );
  }

  Widget _emailView(Widget? brand) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (brand != null) ...[brand, const SizedBox(height: TaSpace.md)],
      EmailLoginForm(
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
