import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../shipment/shipment_data.dart';

/// Única porta de saída da conta: toda entrada passa pelo aviso de pendências.
/// Com viagem do motorista em andamento, a confirmação é mais forte.
void confirmLogout(BuildContext context) =>
    Navigator.of(context)
        .push(MaterialPageRoute(builder: (_) => const _LogoutGate()));

class _LogoutGate extends StatefulWidget {
  const _LogoutGate();

  @override
  State<_LogoutGate> createState() => _LogoutGateState();
}

class _LogoutGateState extends State<_LogoutGate> {
  Future<Trip?>? _trip;

  /// Pela lista guardada, e não pelo rastreio: desligado, a viagem continua.
  Future<Trip?> _open(AppServices services) async {
    if (!services.auth.onlyDrives) return null;
    final reader = TripReader(services);
    try {
      final list = await reader.cached();
      return list.trips.where((t) => t.status == 'DISPATCHED').firstOrNull;
    } finally {
      reader.close();
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<Trip?>(
    future: _trip ??= _open(Services.of(context)),
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done) {
        return const Scaffold(body: Center(child: CircularProgressIndicator()));
      }
      final trip = snapshot.data;
      return trip == null ? const _LogoutScreen() : _LeaveTripScreen(trip);
    },
  );
}

/// Sair com o caminhão na estrada: diz o que acontece e só sai deslizando.
class _LeaveTripScreen extends StatefulWidget {
  const _LeaveTripScreen(this.trip);

  final Trip trip;

  @override
  State<_LeaveTripScreen> createState() => _LeaveTripScreenState();
}

class _LeaveTripScreenState extends State<_LeaveTripScreen> {
  double _slid = 0;
  bool _leaving = false;

  static bool _byCode(String? token) {
    try {
      final payload = base64Url.normalize(token!.split('.')[1]);
      final claims = jsonDecode(utf8.decode(base64Url.decode(payload))) as Map;
      return claims['by_code'] == true;
    } catch (_) {
      return false;
    }
  }

  Future<void> _leave() async {
    if (_leaving) return;
    setState(() => _leaving = true);
    final services = Services.of(context);
    final navigator = Navigator.of(context);
    await services.tracker.leaving(widget.trip.id);
    navigator.popUntil((route) => route.isFirst);
    await services.logout();
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final t = Theme.of(context).textTheme;
    final waiting =
        services.outbox.pendingCount -
        services.outbox.heldForOthersCount +
        services.mail.waiting(services.outbox.identity.actorId);
    // Como a pessoa entrou está no próprio token, e não no cadastro.
    final byCode = _byCode(services.auth.token);
    final lines = [
      'A viagem deixa de ser acompanhada.',
      'A fazenda é avisada que você saiu. Sem internet, só quando você entrar '
          'de novo.',
      byCode
          ? 'Para voltar, peça um código novo. O antigo não vale.'
          : 'Para voltar, entre com seu e-mail e senha.',
      if (waiting > 0) 'O que não foi enviado fica guardado neste celular.',
    ];
    return GuidedPage(
      title: 'Sair',
      question: 'Você está em viagem. Sair mesmo?',
      speech:
          'Você está em viagem. ${lines.join(' ')} Para sair, deslize o '
          'controle até o fim.',
      footer: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          FilledButton(
            key: const ValueKey('logout-stay'),
            style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
            onPressed: _leaving ? null : () => Navigator.of(context).pop(),
            child: const Text('Ficar na viagem'),
          ),
          const SizedBox(height: TaSpace.md),
          Text(
            _leaving ? 'Saindo...' : 'Para sair, deslize até o fim',
            textAlign: TextAlign.center,
            style: t.titleMedium,
          ),
          // Com leitor de tela não dá para arrastar: tocar duas vezes e
          // segurar faz o mesmo.
          Semantics(
            button: true,
            excludeSemantics: true,
            label: 'Sair da conta. Toque duas vezes e segure.',
            onLongPress: _leaving ? null : () => unawaited(_leave()),
            child: SliderTheme(
              data: SliderTheme.of(context).copyWith(
                trackHeight: 40,
                thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 28),
                activeTrackColor: TaColors.clay,
                inactiveTrackColor: TaColors.clayBg,
                thumbColor: TaColors.clay,
              ),
              child: Slider(
                key: const ValueKey('logout-slide'),
                value: _slid,
                // Tocar no fim não sai: tem de arrastar.
                allowedInteraction: SliderInteraction.slideThumb,
                onChanged: _leaving ? null : (v) => setState(() => _slid = v),
                onChangeEnd: (v) {
                  if (v >= 0.95) {
                    unawaited(_leave());
                  } else {
                    setState(() => _slid = 0);
                  }
                },
              ),
            ),
          ),
        ],
      ),
      children: [
        Icon(TaIcons.truck, size: 120, color: TaColors.clay),
        for (final line in lines) ...[
          const SizedBox(height: TaSpace.sm),
          Text(line, textAlign: TextAlign.center, style: t.titleLarge),
        ],
      ],
    );
  }
}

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
        final count =
            outbox.pendingCount -
            outbox.heldForOthersCount +
            services.mail.waiting(outbox.identity.actorId);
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
