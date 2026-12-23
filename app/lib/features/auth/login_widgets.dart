import 'dart:math' as math;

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
    this.compact = false,
  });

  final IconData icon;
  final String message;

  /// Falso para o que não é erro (estar sem internet, AGENTS §2.4).
  final bool alert;

  /// Dentro do brinco, onde o recado divide a altura com o teclado.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      liveRegion: true,
      child: Container(
        // Afasta o recado da borda inclinada do brinco.
        margin: compact
            ? const EdgeInsets.fromLTRB(TaSpace.xs, TaSpace.xs, TaSpace.xs, 0)
            : null,
        padding: compact
            ? const EdgeInsets.symmetric(
                horizontal: TaSpace.sm,
                vertical: TaSpace.xs,
              )
            : const EdgeInsets.all(TaSpace.md),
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
            Icon(
              icon,
              size: compact ? 24 : 44,
              color: alert ? TaColors.clay : TaColors.ink,
            ),
            SizedBox(width: compact ? TaSpace.sm : TaSpace.md),
            Expanded(
              child: Text(
                message,
                style: Theme.of(context).textTheme.titleMedium!.copyWith(
                  color: TaColors.ink,
                  fontSize: compact ? 15 : null,
                  height: compact ? 1.2 : null,
                ),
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

  /// Celular bloqueado: o recado fica na tela até alguém conseguir entrar.
  static LoginFailure? blocked(AuthSession? auth) {
    final notice = auth?.blockedNotice;
    return notice == null ? null : LoginFailure(Icons.block, notice);
  }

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
      AuthFeedbackKind.blocked => Icons.block,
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
  Widget build(BuildContext context) => OutlinedButton(
    style: OutlinedButton.styleFrom(
      foregroundColor: TaColors.paperInk,
      side: BorderSide(color: TaColors.paperInkSoft, width: 2),
      minimumSize: const Size(72, 64),
      padding: const EdgeInsets.symmetric(
        horizontal: TaSpace.xs,
        vertical: TaSpace.xs,
      ),
    ),
    onPressed: onPressed,
    // Figura em cima da palavra, como o "Ouvir": cabem dois lado a lado.
    child: Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Icon(icon, size: 26),
        Text(
          label,
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 16, height: 1.15),
        ),
      ],
    ),
  );
}

/// Botão principal da entrada, com o carregando dentro dele. Sobre o brinco
/// ([onTag]) as cores invertem: tinta estampada com letra amarela.
class LoginButton extends StatelessWidget {
  const LoginButton({
    super.key,
    required this.busy,
    required this.onPressed,
    this.onTag = false,
  });

  final bool busy;
  final VoidCallback? onPressed;
  final bool onTag;

  @override
  Widget build(BuildContext context) => FilledButton.icon(
    style: onTag
        ? FilledButton.styleFrom(
            backgroundColor: TaColors.stamp,
            foregroundColor: TaColors.tagYellow,
            disabledBackgroundColor: TaColors.stamp,
            disabledForegroundColor: TaColors.tagYellow,
            side: BorderSide.none,
            minimumSize: const Size(64, 64),
          )
        : FilledButton.styleFrom(
            disabledBackgroundColor: TaColors.paperInk.withValues(alpha: .14),
            disabledForegroundColor: TaColors.paperInkSoft,
            // Tela baixa: o teclado inteiro vem primeiro.
            minimumSize: Size(64, math.min(TaMetrics.tap, 64)),
          ),
    onPressed: busy ? null : onPressed,
    icon: busy
        ? SizedBox(
            width: 28,
            height: 28,
            child: CircularProgressIndicator(
              strokeWidth: 3,
              color: onTag ? TaColors.tagYellow : TaColors.paperInk,
            ),
          )
        : const Icon(Icons.login_rounded),
    label: Text(busy ? 'Entrando…' : 'Entrar'),
  );
}

/// As casas do código, em dois grupos como o site mostra. Papel claro e tinta
/// estampada, nas três paletas.
class CodeBoxes extends StatelessWidget {
  const CodeBoxes({super.key, required this.code, required this.length});

  final String code;
  final int length;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.displayMedium!.copyWith(
      color: TaColors.stamp,
      fontSize: 36,
      height: 1,
    );
    return Semantics(
      label: code.isEmpty ? 'Nada digitado' : code.split('').join(' '),
      excludeSemantics: true,
      child: Row(
        children: [
          for (var i = 0; i < length; i++) ...[
            if (i > 0)
              SizedBox(width: i == length ~/ 2 ? TaSpace.md : TaSpace.xs),
            Expanded(
              child: Container(
                key: ValueKey('code-box-$i'),
                height: 56,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: TaColors.paperInk,
                  borderRadius: const BorderRadius.all(TaRadius.rSm),
                  border: Border.all(
                    color: i == code.length
                        ? TaColors.stamp
                        : TaColors.stamp.withValues(alpha: .4),
                    width: i == code.length ? 4 : 1.5,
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
