import 'dart:async';
import 'dart:isolate';
import 'dart:ui';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:workmanager/workmanager.dart';

import '../auth/auth_session.dart';
import '../services.dart';
import 'field_mail.dart';
import 'outbox.dart';
import 'sync_service.dart';

const _portName = 'traceagro.sync';

/// Quem guarda o pedido de envio com o sistema do celular.
abstract class SendScheduler {
  Future<void> schedule();
  Future<void> cancel();
}

/// WorkManager do Android: acorda o aplicativo quando houver rede, mesmo
/// fechado ou com o celular descansando. Quem escolhe a hora é o sistema, que
/// pode segurar alguns minutos para poupar bateria.
class DeviceSendScheduler implements SendScheduler {
  static const _soon = 'traceagro.send';
  static const _often = 'traceagro.send.often';

  @override
  Future<void> schedule() async {
    final network = Constraints(networkType: NetworkType.connected);
    await Workmanager().registerOneOffTask(
      _soon,
      _soon,
      constraints: network,
      existingWorkPolicy: ExistingWorkPolicy.keep,
      backoffPolicy: BackoffPolicy.exponential,
      backoffPolicyDelay: const Duration(seconds: 30),
    );
    // Reserva: a espera entre tentativas cresce até horas.
    await Workmanager().registerPeriodicTask(
      _often,
      _often,
      frequency: const Duration(minutes: 15),
      constraints: network,
      existingWorkPolicy: ExistingPeriodicWorkPolicy.keep,
    );
  }

  @override
  Future<void> cancel() async {
    await Workmanager().cancelByUniqueName(_soon);
    await Workmanager().cancelByUniqueName(_often);
  }
}

/// Porta de entrada do sistema quando o aplicativo não está aberto.
@pragma('vm:entry-point')
void backgroundSendDispatcher() =>
    Workmanager().executeTask((_, _) => sendInBackground());

/// Liga o envio em segundo plano ao aplicativo aberto: pede ao sistema quando
/// há fila, desfaz quando ela acaba, e atende quem acordar.
class BackgroundSend {
  BackgroundSend(this.services, {required this.scheduler});

  /// Só no Android; nos outros sistemas o envio continua com o app aberto.
  static Future<BackgroundSend?> attach(AppServices services) async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return null;
    try {
      await Workmanager().initialize(backgroundSendDispatcher);
    } catch (_) {
      // Aparelho sem o serviço: fica o envio com o aplicativo aberto.
      return null;
    }
    return BackgroundSend(services, scheduler: DeviceSendScheduler())..start();
  }

  final AppServices services;
  final SendScheduler scheduler;

  StreamSubscription<void>? _watch;
  AppLifecycleListener? _life;
  final _port = ReceivePort();
  bool? _scheduled;

  void start() {
    IsolateNameServer.removePortNameMapping(_portName);
    IsolateNameServer.registerPortWithName(_port.sendPort, _portName);
    _port.listen((message) => unawaited(_answer(message as SendPort)));
    _watch = services.outbox.changes.listen((_) => unawaited(_follow()));
    services.mail.addListener(_followMail);
    _life = AppLifecycleListener(
      onHide: () {
        // O pedido anterior pode já ter rodado: garante um para esta saída.
        _scheduled = null;
        unawaited(_follow());
      },
      onShow: () => unawaited(resumed()),
    );
    unawaited(_follow());
  }

  void _followMail() => unawaited(_follow());

  bool get _hasWork =>
      services.outbox.pending.isNotEmpty ||
      services.mail.waiting(services.outbox.identity.actorId) > 0;

  Future<void> _follow() async {
    final wanted = _hasWork;
    if (wanted == _scheduled) return;
    _scheduled = wanted;
    try {
      await (wanted ? scheduler.schedule() : scheduler.cancel());
    } catch (_) {
      _scheduled = null;
    }
  }

  /// Voltou para a frente: o que subiu com o app fechado sai da fila daqui.
  Future<void> resumed() async {
    await services.outbox.adoptVerdicts();
    if (_hasWork) await services.sync.sync();
  }

  /// Dois envios ao mesmo tempo não estragam nada (R23), mas gastam: se este
  /// lado está vivo, é ele que envia.
  Future<void> _answer(SendPort reply) async {
    reply.send(null);
    final outcome = await services.sync.sendNow();
    await services.sync.sendPhotos();
    reply.send(_finished(outcome));
  }

  void dispose() {
    IsolateNameServer.removePortNameMapping(_portName);
    _port.close();
    services.mail.removeListener(_followMail);
    _life?.dispose();
    unawaited(_watch?.cancel());
  }
}

/// Recusado e suspenso não se resolvem tentando de novo daqui a pouco.
bool _finished(SendOutcome outcome) =>
    outcome != SendOutcome.noConnection && outcome != SendOutcome.partly;

/// Trabalho acordado pelo sistema. Falso pede outra tentativa mais tarde.
Future<bool> sendInBackground({http.Client? client}) async =>
    await _askOpenApp() ?? await sendWithAppClosed(client: client);

/// Nulo quando não há aplicativo vivo para enviar.
Future<bool?> _askOpenApp() async {
  final app = IsolateNameServer.lookupPortByName(_portName);
  if (app == null) return null;
  final answers = ReceivePort();
  final queue = StreamIterator<Object?>(answers);
  try {
    app.send(answers.sendPort);
    // Porta de um aplicativo que já fechou não responde.
    await queue.moveNext().timeout(const Duration(seconds: 3));
    await queue.moveNext().timeout(const Duration(minutes: 2));
    return queue.current == true;
  } on TimeoutException {
    return null;
  } finally {
    unawaited(queue.cancel());
    answers.close();
  }
}

/// Envia direto do que está gravado, sem tela. Só lê a fila e a sessão: o
/// resultado fica à parte e o aplicativo junta quando abrir. Gravar a fila
/// daqui poderia apagar um registro feito no mesmo instante.
@visibleForTesting
Future<bool> sendWithAppClosed({http.Client? client}) async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.reload();
  final auth = AuthSession(baseUrl: apiBaseUrl, client: client);
  await auth.restore();
  if (!auth.isAuthenticated || auth.suspended || auth.mustChangePassword) {
    return true;
  }
  final outbox = Outbox(readOnly: true);
  await outbox.restore();
  outbox.setIdentity(auth.identity);
  // Só lê: o que subir daqui o aplicativo manda de novo, sem duplicar.
  final mail = FieldMail(readOnly: true);
  await mail.restore();
  final actorId = auth.identity.actorId;
  if (outbox.pending.isEmpty && mail.waiting(actorId) == 0) return true;

  var ended = false;
  final sync = SyncService(
    outbox: outbox,
    baseUrl: apiBaseUrl,
    // Sem a sessão inteira: daqui não se troca fazenda nem se sai da conta.
    tokenProvider: () => auth.token,
    onUnauthorized: () => ended = true,
    mail: mail,
    client: client,
  );
  final outcome = await sync.sendNow();
  await outbox.saveVerdicts();
  await sync.sendPhotos();
  // Sessão vencida: insistir não adianta; a pessoa entra e a fila sobe.
  // O que ainda ficou na fila de recados pede outra tentativa.
  return ended || (_finished(outcome) && mail.waiting(actorId) == 0);
}
