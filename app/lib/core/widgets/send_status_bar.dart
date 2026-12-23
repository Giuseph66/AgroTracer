import 'dart:async';

import 'package:flutter/material.dart';

import '../services.dart';
import '../sync/sync_service.dart';
import '../theme/tokens.dart';
import '../ui_profile/shell_tabs.dart';
import '../ui_profile/ui_action.dart';

/// O que falta enviar, em uma linha no pé da tela: sempre à vista (Doc 8 §5) e
/// sem empurrar o trabalho para baixo. A altura não muda com o estado, e
/// tentar sozinho em segundo plano não mexe na frase; só o toque da pessoa
/// mostra "Enviando" e no que deu.
class SendStatusBar extends StatefulWidget {
  const SendStatusBar({super.key, this.onDark = false});

  /// Embaixo da barra de navegação, que é verde-escura.
  final bool onDark;

  @override
  State<SendStatusBar> createState() => _SendStatusBarState();
}

class _SendStatusBarState extends State<SendStatusBar> {
  bool _sending = false;
  SendOutcome? _result;
  Timer? _forget;

  @override
  void dispose() {
    _forget?.cancel();
    super.dispose();
  }

  Future<void> _send() async {
    if (_sending) return;
    _forget?.cancel();
    setState(() {
      _sending = true;
      _result = null;
    });
    // Recusa imediata (sem rede) também precisa ser vista como tentativa.
    final (outcome, _) = await (
      Services.of(context).sync.sendNow(),
      Future<void>.delayed(const Duration(milliseconds: 700)),
    ).wait;
    if (!mounted) return;
    setState(() {
      _sending = false;
      _result = outcome;
    });
    _forget = Timer(const Duration(seconds: 6), () {
      if (mounted) setState(() => _result = null);
    });
  }

  static String _records(int n) => n == 1 ? '1 registro' : '$n registros';

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return StreamBuilder<void>(
      stream: services.outbox.changes,
      builder: (context, _) => ListenableBuilder(
        listenable: Listenable.merge([
          services.sync,
          services.auth,
          services.mail,
        ]),
        builder: (context, _) => _bar(context, services),
      ),
    );
  }

  Widget _bar(BuildContext context, AppServices services) {
    // Respostas de aviso esperando contam junto: não está "tudo enviado".
    final pending =
        services.outbox.pendingCount +
        services.mail.waiting(services.outbox.identity.actorId);
    final others = services.outbox.heldForOthersCount;
    final mine = pending - others;
    final conflicts = services.outbox.conflictCount;
    final suspended = services.auth.suspended;
    final online = services.sync.connectivity != ConnectivityState.offline;
    final dark = widget.onDark;
    final soft = dark ? TaColors.paperInkSoft : TaColors.inkSoft;

    final (IconData icon, String text) = _sending
        ? (Icons.cloud_upload_outlined, 'Enviando…')
        : conflicts > 0
        ? (
            Icons.priority_high,
            conflicts == 1
                ? '1 registro precisa de você'
                : '${_records(conflicts)} precisam de você',
          )
        : _result == SendOutcome.noConnection
        ? (Icons.cloud_off_outlined, 'Sem internet. Envio sozinho depois.')
        : _result == SendOutcome.partly
        ? (Icons.cloud_upload_outlined, 'Enviei uma parte. Falta $pending.')
        : pending == 0
        ? (
            Icons.check_circle_outline,
            _result == SendOutcome.sent ? 'Enviado!' : 'Tudo enviado',
          )
        : suspended
        ? (
            Icons.pause_circle_outline,
            '${_records(pending)} ${pending == 1 ? 'guardado' : 'guardados'}'
                ' aqui',
          )
        : mine == 0
        ? (
            Icons.person_outline,
            '${_records(others)} de outra pessoa '
                '${others == 1 ? 'espera' : 'esperam'} ela entrar',
          )
        : online
        ? (Icons.cloud_upload_outlined, 'Enviando ${_records(pending)}')
        : (Icons.cloud_off_outlined, '${_records(pending)} esperando internet');

    final alert = conflicts > 0 && !_sending;
    final canSend = mine > 0 && !suspended && !_sending;
    final action = alert ? 'Ver' : (canSend ? 'Enviar' : null);
    final VoidCallback? onTap = alert
        ? () => ShellTabs.maybeOf(context)?.select(ShellTab.pending)
        : (canSend ? _send : null);
    final fg = alert ? TaColors.clay : soft;
    final strong = alert
        ? TaColors.clay
        : (dark ? TaColors.paperInk : TaColors.ink);
    final style = Theme.of(context).textTheme.bodyMedium!
        .copyWith(fontSize: 15, height: 1.2);

    return Semantics(
      container: true,
      liveRegion: _sending || _result != null,
      button: onTap != null,
      label: action == null ? text : '$text. $action',
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        key: const ValueKey('send-status'),
        color: alert
            ? TaColors.clayBg
            : (dark ? TaColors.pastureDeep : TaColors.paperDim),
        shape: Border(
          top: BorderSide(color: dark ? TaColors.pastureDeep : TaColors.line),
        ),
        child: InkWell(
          onTap: onTap,
          child: SafeArea(
            top: false,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: TaSpace.md),
                child: Row(
                  children: [
                    SizedBox.square(
                      dimension: 20,
                      child: _sending
                          ? CircularProgressIndicator(
                              strokeWidth: 2.4,
                              color: strong,
                            )
                          : Icon(icon, size: 20, color: fg),
                    ),
                    const SizedBox(width: TaSpace.sm),
                    Expanded(
                      child: Text(
                        text,
                        style: style.copyWith(
                          color: pending == 0 && !alert ? soft : strong,
                        ),
                      ),
                    ),
                    if (action != null) ...[
                      const SizedBox(width: TaSpace.sm),
                      Text(
                        action,
                        style: style.copyWith(
                          color: strong,
                          fontWeight: FontWeight.w700,
                          decoration: TextDecoration.underline,
                          decorationColor: strong,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
