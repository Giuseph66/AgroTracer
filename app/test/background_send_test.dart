import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/background_send.dart';
import 'package:traceagro_app/core/sync/outbox.dart';
import 'package:traceagro_app/domain/models.dart';

import 'support/fake_api.dart';

const _queue = 'traceagro.outbox.v1';
const _verdicts = 'traceagro.outbox.verdicts';

class _Scheduler implements SendScheduler {
  final calls = <String>[];
  @override
  Future<void> schedule() async => calls.add('pede');
  @override
  Future<void> cancel() async => calls.add('desfaz');
}

OutboxEntry _weigh(Outbox outbox, String tag) => outbox.enqueue(
  kind: EventKind.weighing,
  subjectId: 'animal-$tag',
  animalId: 'animal-$tag',
  subjectLabel: tag,
  payload: const {'weightKg': 300},
);

Future<void> _settle() => Future<void>.delayed(Duration.zero);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  /// Alguém entrou, registrou sem internet e fechou o aplicativo.
  Future<(FakeApi, OutboxEntry)> closedWithOne() async {
    final api = FakeApi(['OPER']);
    final app = await appServices(api);
    api.offline = true;
    app.sync.stop();
    final entry = _weigh(app.outbox, '4127');
    await app.outbox.flush();
    app.dispose();
    api.offline = false;
    return (api, entry);
  }

  test('com o app fechado sobe uma vez, e o app junta ao abrir', () async {
    final (api, entry) = await closedWithOne();
    final prefs = await SharedPreferences.getInstance();
    final queue = prefs.getString(_queue);

    expect(await sendInBackground(client: api.client), isTrue);
    expect(api.received.single['eventId'], entry.eventId);
    // A fila gravada é do aplicativo: daqui ninguém mexe nela.
    expect(prefs.getString(_queue), queue);

    final reopened = Outbox();
    await reopened.restore();
    expect(reopened.entries.single.state, SyncState.acceptedByApi);
    expect(prefs.containsKey(_verdicts), isFalse);
    final again = Outbox();
    await again.restore();
    expect(again.entries.single.state, SyncState.acceptedByApi);
  });

  test('registro feito enquanto o outro lado enviava não some', () async {
    final (api, entry) = await closedWithOne();
    final app = Outbox();
    await app.restore();
    final fresh = _weigh(app, '5010');
    await app.flush();
    expect(await sendInBackground(client: api.client), isTrue);
    await app.adoptVerdicts();
    expect(
      {for (final e in app.entries) e.eventId},
      {entry.eventId, fresh.eventId},
    );
    expect(
      app.entries.firstWhere((e) => e.eventId == entry.eventId).state,
      SyncState.acceptedByApi,
    );
  });

  test('sem servidor pede outra tentativa e a fila fica', () async {
    final (api, _) = await closedWithOne();
    api.offline = true;
    expect(await sendInBackground(client: api.client), isFalse);
    final app = Outbox();
    await app.restore();
    expect(app.entries.single.state, SyncState.pendingSync);
  });

  test('sem conta aberta, ou com ela vencida, não insiste', () async {
    final (api, _) = await closedWithOne();
    api.expired = true;
    expect(await sendInBackground(client: api.client), isTrue);
    expect(api.received, isEmpty);
    final prefs = await SharedPreferences.getInstance();
    // Quem encerra a sessão é o aplicativo, não o trabalho de fundo.
    expect(prefs.getString('traceagro.auth.token'), isNotNull);

    await prefs.remove('traceagro.auth.token');
    final before = api.requests.length;
    expect(await sendInBackground(client: api.client), isTrue);
    expect(api.requests, hasLength(before));
  });

  test('fila que não se entende não é apagada daqui', () async {
    final (api, _) = await closedWithOne();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_queue, '{torta');
    expect(await sendInBackground(client: api.client), isTrue);
    expect(prefs.getString(_queue), '{torta');
  });

  test(
    'app vivo: é ele que envia, e o pedido ao sistema acompanha a fila',
    () async {
      final api = FakeApi(['OPER']);
      final AppServices app = await appServices(api);
      await _settle();
      app.sync.stop();
      final scheduler = _Scheduler();
      final background = BackgroundSend(app, scheduler: scheduler)..start();
      await _settle();
      scheduler.calls.clear();

      _weigh(app.outbox, '4127');
      _weigh(app.outbox, '5010');
      await _settle();
      expect(scheduler.calls, ['pede']);

      // Cliente que falharia: prova que não foi por aqui.
      final other = FakeApi(['OPER'])..offline = true;
      expect(await sendInBackground(client: other.client), isTrue);
      expect(other.requests, isEmpty);
      expect(api.received, hasLength(2));
      await _settle();
      expect(scheduler.calls, ['pede', 'desfaz']);
      background.dispose();
      app.dispose();
    },
  );
}
