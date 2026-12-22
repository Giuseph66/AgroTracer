import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/guided.dart';

/// Única porta de saída da conta: toda entrada passa pelo aviso de pendências.
void confirmLogout(BuildContext context) => Navigator.of(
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
