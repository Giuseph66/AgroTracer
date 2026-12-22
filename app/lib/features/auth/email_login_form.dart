import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import 'login_widgets.dart';

/// Entrada por e-mail e senha, para quem tem conta no site.
class EmailLoginForm extends StatefulWidget {
  const EmailLoginForm({super.key, required this.onFailure});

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

  Future<void> _submit() async {
    if (_sending) return;
    final services = Services.of(context);
    setState(() {
      _sending = true;
      _failure = null;
    });
    widget.onFailure(null);
    final ok = await services.login(_email.text.trim(), _password.text);
    // Entrando, o AuthGate já tirou esta tela da árvore.
    if (!mounted) return;
    setState(() {
      _sending = false;
      if (!ok) _failure = LoginFailure.from(services.auth);
    });
    widget.onFailure(_failure);
  }

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final failure = _failure;
    return AutofillGroup(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (failure != null) ...[
            LoginNotice(icon: failure.icon, message: failure.message),
            const SizedBox(height: TaSpace.md),
          ],
          _label(context, 'E-mail de trabalho'),
          TextField(
            key: const ValueKey('login-email'),
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            textInputAction: TextInputAction.next,
            autofillHints: const [AutofillHints.username],
            style: TextStyle(color: TaColors.ink),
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
            style: TextStyle(color: TaColors.ink),
            onSubmitted: (_) => _submit(),
            decoration: _decoration(Icons.key_outlined).copyWith(
              suffixIcon: IconButton(
                tooltip: _obscure ? 'Mostrar senha' : 'Ocultar senha',
                color: TaColors.inkSoft,
                onPressed: () => setState(() => _obscure = !_obscure),
                icon: Icon(
                  _obscure
                      ? Icons.visibility_outlined
                      : Icons.visibility_off_outlined,
                ),
              ),
            ),
          ),
          const SizedBox(height: TaSpace.lg),
          LoginButton(busy: _sending, onPressed: _submit),
        ],
      ),
    );
  }

  Widget _label(BuildContext context, String text) => Padding(
    padding: const EdgeInsets.only(bottom: TaSpace.xs),
    child: Text(
      text,
      style: Theme.of(
        context,
      ).textTheme.titleMedium!.copyWith(color: TaColors.paperInk),
    ),
  );

  InputDecoration _decoration(IconData icon) {
    OutlineInputBorder border(Color color, double width) => OutlineInputBorder(
      borderRadius: const BorderRadius.all(TaRadius.rSm),
      borderSide: BorderSide(color: color, width: width),
    );
    return InputDecoration(
      prefixIcon: Icon(icon, color: TaColors.inkSoft),
      filled: true,
      fillColor: TaColors.paper,
      contentPadding: const EdgeInsets.symmetric(
        horizontal: TaSpace.md,
        vertical: TaSpace.lg,
      ),
      border: border(TaColors.edge, 2),
      enabledBorder: border(TaColors.edge, 2),
      focusedBorder: border(TaColors.tagYellow, 3),
    );
  }
}
