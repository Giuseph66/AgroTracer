import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/number_pad.dart';
import 'login_tag.dart';
import 'login_widgets.dart';
import 'terms_check.dart';

/// Entrada por e-mail e senha, para quem tem conta no site.
class EmailLoginForm extends StatefulWidget {
  const EmailLoginForm({
    super.key,
    required this.onFailure,
    this.tagHeight = 0,
    required this.agreed,
    required this.onAgreed,
  });

  final bool agreed;
  final ValueChanged<bool> onAgreed;

  /// Altura mínima do brinco, para ele ocupar a tela.
  final double tagHeight;

  /// A tela dona do formulário fala o erro e o põe no botão "Ouvir".
  final ValueChanged<LoginFailure?> onFailure;

  @override
  State<EmailLoginForm> createState() => _EmailLoginFormState();
}

class _EmailLoginFormState extends State<EmailLoginForm> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _obscure = true;
  bool _sending = false;
  LoginFailure? _failure;

  /// Recusas até aqui: cada uma balança o brinco.
  int _refusals = 0;

  /// Quem ligou a verificação em duas etapas digita mais 6 números. O e-mail e
  /// a senha ficam guardados nos campos enquanto isso.
  bool _askingCode = false;
  bool _codeAlert = false;
  String _code = '';

  static const _codeLength = 6;

  void _type(String value) {
    if (_sending) return;
    setState(() => _code = value);
    if (value.length == _codeLength) _submit();
  }

  Future<void> _submit() async {
    if (_sending) return;
    final services = Services.of(context);
    if (!widget.agreed) {
      const failure = LoginFailure(Icons.check_box_outlined, termsAsk);
      setState(() => _failure = failure);
      widget.onFailure(failure);
      return;
    }
    setState(() {
      _sending = true;
      _failure = null;
    });
    widget.onFailure(null);
    final ok = await services.login(
      _email.text.trim(),
      _password.text,
      twoStepCode: _askingCode && _code.length == _codeLength ? _code : null,
    );
    if (ok) unawaited(services.recordTerms());
    // Entrando, o AuthGate já tirou esta tela da árvore.
    if (!mounted) return;
    setState(() {
      _sending = false;
      if (ok) return;
      _failure = LoginFailure.from(services.auth);
      final kind = services.auth.feedbackKind;
      final wrong = kind == AuthFeedbackKind.twoStepWrong;
      if (kind == AuthFeedbackKind.twoStep || wrong) {
        _askingCode = true;
        _code = '';
      } else if (kind == AuthFeedbackKind.credentials ||
          kind == AuthFeedbackKind.suspended) {
        _askingCode = false;
        _code = '';
      }
      _codeAlert = kind != AuthFeedbackKind.twoStep;
      // Pedir o segundo código não é recusa.
      if (_codeAlert && kind != AuthFeedbackKind.connection) _refusals++;
    });
    widget.onFailure(_failure);
  }

  Widget _codeStep(LoginFailure? failure) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      LoginTag(
        swing: _refusals,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (failure != null) ...[
              LoginNotice(
                icon: failure.icon,
                message: failure.message,
                alert: _codeAlert,
                compact: true,
              ),
              const SizedBox(height: TaSpace.sm),
            ],
            CodeBoxes(code: _code, length: _codeLength),
          ],
        ),
      ),
      const SizedBox(height: TaSpace.md),
      NumberPad(
        value: _code,
        onChanged: _type,
        maxLength: _codeLength,
        compact: true,
      ),
      const SizedBox(height: TaSpace.sm),
      LoginButton(
        busy: _sending,
        onPressed: _code.length == _codeLength ? _submit : null,
      ),
      const SizedBox(height: TaSpace.sm),
      LoginLink(
        key: const ValueKey('login-other-email'),
        icon: Icons.mail_outline,
        label: 'Trocar e-mail ou senha',
        onPressed: _sending
            ? null
            : () {
                setState(() {
                  _askingCode = false;
                  _code = '';
                  _failure = null;
                });
                widget.onFailure(null);
              },
      ),
    ],
  );

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final failure = _failure;
    if (_askingCode) return _codeStep(failure);
    return LoginTag(
      swing: _refusals,
      // Campos claros com tinta estampada: a paleta escura não vale sobre o
      // amarelo do brinco.
      child: TextSelectionTheme(
        data: TextSelectionThemeData(
          cursorColor: TaColors.stamp,
          selectionColor: TaColors.tagYellow.withValues(alpha: .5),
          selectionHandleColor: TaColors.stamp,
        ),
        child: AutofillGroup(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: widget.tagHeight),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'Sua conta',
                  textAlign: TextAlign.center,
                  style: Theme.of(
                    context,
                  ).textTheme.headlineMedium!.copyWith(color: TaColors.stamp),
                ),
                const SizedBox(height: TaSpace.lg),
                if (failure != null) ...[
                  LoginNotice(
                    icon: failure.icon,
                    message: failure.message,
                    compact: true,
                  ),
                  const SizedBox(height: TaSpace.sm),
                ],
                _label(context, 'E-mail de trabalho'),
                TextField(
                  key: const ValueKey('login-email'),
                  controller: _email,
                  keyboardType: TextInputType.emailAddress,
                  textInputAction: TextInputAction.next,
                  autofillHints: const [AutofillHints.username],
                  cursorColor: TaColors.stamp,
                  style: TextStyle(color: TaColors.stamp),
                  decoration: _decoration(Icons.badge_outlined),
                ),
                const SizedBox(height: TaSpace.md),
                _label(context, 'Senha'),
                TextField(
                  key: const ValueKey('login-password'),
                  controller: _password,
                  obscureText: _obscure,
                  textInputAction: TextInputAction.done,
                  autofillHints: const [AutofillHints.password],
                  cursorColor: TaColors.stamp,
                  style: TextStyle(color: TaColors.stamp),
                  onSubmitted: (_) => _submit(),
                  decoration: _decoration(Icons.key_outlined).copyWith(
                    suffixIcon: IconButton(
                      tooltip: _obscure ? 'Mostrar senha' : 'Ocultar senha',
                      color: TaColors.stamp,
                      onPressed: () => setState(() => _obscure = !_obscure),
                      icon: Icon(
                        _obscure
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: TaSpace.md),
                TermsCheck(
                  agreed: widget.agreed,
                  onTag: true,
                  onChanged: (value) {
                    widget.onAgreed(value);
                    if (value && _failure?.message == termsAsk) {
                      setState(() => _failure = null);
                      widget.onFailure(null);
                    }
                  },
                ),
                const SizedBox(height: TaSpace.md),
                LoginButton(busy: _sending, onPressed: _submit, onTag: true),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _label(BuildContext context, String text) => Padding(
    padding: const EdgeInsets.only(bottom: TaSpace.xs),
    child: Text(
      text,
      style: Theme.of(
        context,
      ).textTheme.titleMedium!.copyWith(color: TaColors.stamp),
    ),
  );

  InputDecoration _decoration(IconData icon) {
    OutlineInputBorder border(Color color, double width) => OutlineInputBorder(
      borderRadius: const BorderRadius.all(TaRadius.rSm),
      borderSide: BorderSide(color: color, width: width),
    );
    final quiet = TaColors.stamp.withValues(alpha: .4);
    return InputDecoration(
      // Os dois campos com a mesma altura, com ou sem o olho.
      prefixIconConstraints: const BoxConstraints(minWidth: 52, minHeight: 72),
      suffixIconConstraints: const BoxConstraints(minWidth: 56, minHeight: 72),
      prefixIcon: Icon(icon, color: TaColors.stamp.withValues(alpha: .7)),
      filled: true,
      fillColor: TaColors.paperInk,
      contentPadding: const EdgeInsets.symmetric(
        horizontal: TaSpace.md,
        vertical: TaSpace.md,
      ),
      border: border(quiet, 1.5),
      enabledBorder: border(quiet, 1.5),
      focusedBorder: border(TaColors.stamp, 3),
    );
  }
}
