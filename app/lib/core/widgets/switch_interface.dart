import 'package:flutter/material.dart';

import '../theme/tokens.dart';
import '../ui_profile/ui_profile_scope.dart';
import '../ui_profile/ui_style.dart';

/// Quanto a tela de troca fica: o bastante para a pessoa ver que mudou.
const switchingTime = Duration(milliseconds: 1100);

/// Troca a interface de quem está na sessão: pergunta, mostra que está
/// trocando e abre o Início novo. Sem isso a escolha era gravada com a pessoa
/// parada em Ajustes, e parecia que nada tinha acontecido.
Future<void> switchInterface(
  BuildContext context, {
  required String name,
  required UiStyle style,
  Future<void> Function()? apply,
}) async {
  final prefs = UiProfileScope.of(context);
  // Capturado antes: a tela que chamou deixa de existir no meio do caminho.
  final navigator = Navigator.of(context, rootNavigator: true);
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      icon: Icon(style.icon, size: 56, color: TaColors.pastureInk),
      title: const Text('Vamos trocar a sua interface?'),
      content: Text(
        style == prefs.style
            ? 'O app abre de novo no Início, no modo $name.'
            : 'O app abre de novo no Início: $name, com a tela em '
                  '${style.label}.',
        textAlign: TextAlign.center,
      ),
      actionsAlignment: MainAxisAlignment.center,
      actionsOverflowButtonSpacing: TaSpace.sm,
      actions: [
        OutlinedButton(
          key: const ValueKey('switch-cancel'),
          onPressed: () => Navigator.of(context).pop(false),
          child: const Text('Deixar assim'),
        ),
        FilledButton(
          key: const ValueKey('switch-confirm'),
          onPressed: () => Navigator.of(context).pop(true),
          child: const Text('Trocar interface'),
        ),
      ],
    ),
  );
  if (!(confirmed ?? false)) return;

  navigator.push(
    PageRouteBuilder<void>(
      transitionDuration: Duration.zero,
      reverseTransitionDuration: const Duration(milliseconds: 250),
      pageBuilder: (_, _, _) => const _Switching(),
      transitionsBuilder: (_, animation, _, child) =>
          FadeTransition(opacity: animation, child: child),
    ),
  );
  await apply?.call();
  await prefs.setStyle(style);
  await Future<void>.delayed(switchingTime);
  prefs.restart();
  if (navigator.mounted) navigator.popUntil((route) => route.isFirst);
}

class _Switching extends StatelessWidget {
  const _Switching();

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    child: Scaffold(
      key: const ValueKey('switching-interface'),
      backgroundColor: TaColors.pasture,
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Image(
              image: AssetImage('assets/branding/mark.png'),
              width: 96,
              height: 96,
            ),
            const SizedBox(height: TaSpace.lg),
            Text(
              'Trocando a interface…',
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.titleLarge!.copyWith(color: TaColors.paperInk),
            ),
            const SizedBox(height: TaSpace.lg),
            CircularProgressIndicator(color: TaColors.tagYellow),
          ],
        ),
      ),
    ),
  );
}
