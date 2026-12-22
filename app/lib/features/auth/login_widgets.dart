import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../../core/theme/tokens.dart';

/// Recado da tela de entrada: figura grande e frase curta.
class LoginNotice extends StatelessWidget {
  const LoginNotice({
    super.key,
    required this.icon,
    required this.message,
    this.alert = true,
  });

  final IconData icon;
  final String message;

  /// Falso para o que não é erro (estar sem internet, AGENTS §2.4).
  final bool alert;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.all(TaSpace.md),
        decoration: BoxDecoration(
          color: alert ? TaColors.clayBg : TaColors.paper,
          borderRadius: const BorderRadius.all(TaRadius.rMd),
          border: Border.all(
            color: alert ? TaColors.clay : TaColors.edge,
            width: 2,
          ),
        ),
        child: Row(
          children: [
            Icon(icon, size: 44, color: alert ? TaColors.clay : TaColors.ink),
            const SizedBox(width: TaSpace.md),
            Expanded(
              child: Text(
                message,
                style: Theme.of(
                  context,
                ).textTheme.titleMedium!.copyWith(color: TaColors.ink),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Uma tentativa de entrada que falhou, já em palavras de curral.
@immutable
class LoginFailure {
  const LoginFailure(this.icon, this.message);

  static const offline = LoginFailure(
    Icons.wifi_off,
    'Sem internet. A primeira entrada precisa de internet.',
  );

  factory LoginFailure.from(AuthSession auth) {
    if (auth.feedbackKind == AuthFeedbackKind.connection) return offline;
    final message = auth.error ?? 'Não deu para entrar. Tente de novo.';
    // O bloqueio da API dura 15 minutos (device-identity.service.ts).
    if (auth.feedbackKind == AuthFeedbackKind.tooManyTries) {
      return const LoginFailure(
        Icons.hourglass_top,
        'Muitas tentativas. Espere 15 minutos.',
      );
    }
    final icon = switch (auth.feedbackKind) {
      AuthFeedbackKind.credentials ||
      AuthFeedbackKind.twoStepWrong => Icons.error_outline,
      AuthFeedbackKind.twoStep => Icons.phonelink_lock,
      AuthFeedbackKind.suspended => Icons.pause_circle_outline,
      _ => null,
    };
    if (icon != null) return LoginFailure(icon, message);
    return const LoginFailure(
      Icons.hourglass_top,
      'Não deu para entrar agora. Tente daqui a pouco.',
    );
  }

  final IconData icon;
  final String message;
}

/// Botão secundário sobre o verde-pasto: discreto, mas alvo de luva.
class LoginLink extends StatelessWidget {
  const LoginLink({
    super.key,
    required this.icon,
    required this.label,
    required this.onPressed,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => OutlinedButton.icon(
    style: OutlinedButton.styleFrom(
      foregroundColor: TaColors.paperInk,
      side: BorderSide(color: TaColors.paperInkSoft, width: 2),
      minimumSize: const Size(64, 64),
    ),
    onPressed: onPressed,
    icon: Icon(icon),
    label: Text(label, textAlign: TextAlign.center),
  );
}

/// Botão principal da entrada, com o carregando dentro dele.
class LoginButton extends StatelessWidget {
  const LoginButton({super.key, required this.busy, required this.onPressed});

  final bool busy;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => FilledButton.icon(
    style: FilledButton.styleFrom(
      disabledBackgroundColor: TaColors.paperInk.withValues(alpha: .14),
      disabledForegroundColor: TaColors.paperInkSoft,
    ),
    onPressed: busy ? null : onPressed,
    icon: busy
        ? SizedBox(
            width: 28,
            height: 28,
            child: CircularProgressIndicator(
              strokeWidth: 3,
              color: TaColors.paperInk,
            ),
          )
        : const Icon(Icons.login_rounded),
    label: Text(busy ? 'Entrando…' : 'Entrar'),
  );
}
