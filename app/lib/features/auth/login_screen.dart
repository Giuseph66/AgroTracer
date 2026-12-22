import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/number_pad.dart';
import 'email_login_form.dart';
import 'login_widgets.dart';
import 'no_code_help.dart';

enum _LoginView { code, email, help }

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

  /// Copiado da sessão só quando ela para: o reteste automático de conexão
  /// liga e desliga `busy`/`error` e faria o recado piscar.
  bool _noNet = false;
  AuthSession? _auth;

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
    final ok = await services.pair(_code);
    if (ok || !mounted) return;
    final failure = LoginFailure.from(services.auth);
    setState(() {
      _sending = false;
      _code = '';
      _failure = failure;
    });
    unawaited(services.voice.speak(failure.message));
    // `pair` desliga o reteste da sessão: religa para o recado de sem
    // internet sair sozinho quando o sinal voltar.
    if (services.auth.feedbackKind == AuthFeedbackKind.connection) {
      unawaited(services.auth.bootstrap());
    }
  }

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
    _LoginView.email => 'Digite o e-mail e a senha.',
    _LoginView.help => NoCodeHelp.speech,
  };

  String get _speech => switch (_view) {
    _LoginView.code =>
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
          body: SafeArea(
            child: Column(
              children: [
                _topBar(),
                Expanded(
                  child: LayoutBuilder(
                    builder: (context, box) {
                      final wide =
                          _view == _LoginView.code &&
                          box.maxWidth >= 900 &&
                          box.maxWidth > box.maxHeight;
                      return SingleChildScrollView(
                        padding: const EdgeInsets.fromLTRB(
                          TaSpace.md,
                          0,
                          TaSpace.md,
                          TaSpace.md,
                        ),
                        child: ConstrainedBox(
                          constraints: BoxConstraints(
                            minHeight: math.max(0, box.maxHeight - TaSpace.md),
                          ),
                          child: Center(
                            child: ConstrainedBox(
                              constraints: BoxConstraints(
                                maxWidth: wide ? 1100 : 520,
                              ),
                              child: switch (_view) {
                                _LoginView.code => _codeView(wide, box),
                                _LoginView.email => _emailView(),
                                _LoginView.help => const NoCodeHelp(),
                              },
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _topBar() => Padding(
    padding: const EdgeInsets.fromLTRB(
      TaSpace.md,
      TaSpace.sm,
      TaSpace.md,
      TaSpace.sm,
    ),
    child: Row(
      children: [
        Expanded(
          child: _view == _LoginView.code
              ? const SizedBox()
              : Align(
                  alignment: Alignment.centerLeft,
                  child: LoginLink(
                    key: const ValueKey('login-back'),
                    icon: Icons.arrow_back,
                    label: 'Voltar',
                    onPressed: () => _show(_LoginView.code),
                  ),
                ),
        ),
        const SizedBox(width: TaSpace.sm),
        ListenButton(_speech),
      ],
    ),
  );

  Widget _header() {
    final failure = _failure;
    if (failure != null) {
      return LoginNotice(icon: failure.icon, message: failure.message);
    }
    if (_noNet) {
      return LoginNotice(
        icon: LoginFailure.offline.icon,
        message: LoginFailure.offline.message,
        alert: false,
      );
    }
    return const _Brand();
  }

  Widget _codeView(bool wide, BoxConstraints box) {
    final t = Theme.of(context).textTheme;
    final intro = [
      ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 88),
        child: Center(child: _header()),
      ),
      const SizedBox(height: TaSpace.sm),
      Text(
        'Digite o código',
        textAlign: TextAlign.center,
        style: t.headlineMedium!.copyWith(color: TaColors.paperInk),
      ),
    ];
    final entry = [
      _CodeBoxes(code: _code),
      const SizedBox(height: TaSpace.md),
      NumberPad(
        value: _code,
        onChanged: _type,
        maxLength: LoginScreen.codeLength,
        keyHeight: box.maxHeight >= 700 ? 76 : 64,
      ),
      const SizedBox(height: TaSpace.md),
      LoginButton(
        busy: _sending,
        onPressed: _code.length == LoginScreen.codeLength ? _enter : null,
      ),
    ];
    final links = [
      LoginLink(
        icon: Icons.help_outline,
        label: 'Não tenho código',
        onPressed: _sending ? null : () => _show(_LoginView.help),
      ),
      const SizedBox(height: TaSpace.sm),
      LoginLink(
        icon: Icons.mail_outline,
        label: 'Entrar com e-mail',
        onPressed: _sending ? null : () => _show(_LoginView.email),
      ),
    ];
    if (!wide) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ...intro,
          const SizedBox(height: TaSpace.sm),
          ...entry,
          const SizedBox(height: TaSpace.lg),
          ...links,
        ],
      );
    }
    return Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ...intro,
              const SizedBox(height: TaSpace.xl),
              ...links,
            ],
          ),
        ),
        const SizedBox(width: TaSpace.xl),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: entry,
          ),
        ),
      ],
    );
  }

  Widget _emailView() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const _Brand(),
      const SizedBox(height: TaSpace.lg),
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

class _Brand extends StatelessWidget {
  const _Brand();

  @override
  Widget build(BuildContext context) => FittedBox(
    fit: BoxFit.scaleDown,
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Image.asset('assets/branding/emblem.png', height: 72),
        const SizedBox(width: TaSpace.md),
        Text(
          'SOBERANO',
          style: Theme.of(context).textTheme.displayMedium!.copyWith(
            color: TaColors.paperInk,
            fontSize: 30,
            letterSpacing: 1.5,
          ),
        ),
      ],
    ),
  );
}

/// As 8 casas do código, em dois grupos de 4 como o site mostra.
class _CodeBoxes extends StatelessWidget {
  const _CodeBoxes({required this.code});

  final String code;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.displayMedium!.copyWith(
      color: TaColors.ink,
      fontSize: 34,
      height: 1,
    );
    return Semantics(
      label: code.isEmpty ? 'Nada digitado' : code.split('').join(' '),
      excludeSemantics: true,
      child: Row(
        children: [
          for (var i = 0; i < LoginScreen.codeLength; i++) ...[
            if (i > 0) SizedBox(width: i == 4 ? TaSpace.md : TaSpace.xs),
            Expanded(
              child: Container(
                key: ValueKey('code-box-$i'),
                height: 68,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: TaColors.paper,
                  borderRadius: const BorderRadius.all(TaRadius.rSm),
                  border: Border.all(
                    color: i == code.length
                        ? TaColors.tagYellow
                        : TaColors.edge,
                    width: i == code.length ? 4 : 2,
                  ),
                ),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    i < code.length ? code[i] : '',
                    textScaler: TextScaler.noScaling,
                    style: style,
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
