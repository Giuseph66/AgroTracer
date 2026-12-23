import 'dart:async';

import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/tracking/trip_engine.dart';
import 'package:traceagro_app/core/tracking/trip_tracker.dart';

import 'support/fake_positions.dart';
import 'support/test_session.dart';

/// O serviço do celular: segue vivo quando o "app" é fechado e reaberto.
class _Service implements TripEngine {
  String? trip;
  String? ended;
  String? endedTrip;
  int starts = 0;
  int flushes = 0;
  TripHealth now = const TripHealth();

  @override
  Future<void> start({
    required String actorId,
    required String shipmentId,
    required Duration interval,
    required String baseUrl,
  }) async {
    starts++;
    trip = shipmentId;
    ended = endedTrip = null;
  }

  @override
  Future<void> stop(String? shipmentId) async {
    if (shipmentId == null || shipmentId == trip) trip = null;
  }

  @override
  Future<void> flush() async => flushes++;

  final notes = <String>[];

  @override
  Future<void> note(
    String shipmentId,
    String kind, {
    required String baseUrl,
  }) async => notes.add('$shipmentId $kind');

  /// O botão do aviso, ou a resposta do servidor, desliga por fora do app.
  void endsAlone(String reason) {
    ended = reason;
    endedTrip = trip;
    trip = null;
  }

  @override
  Future<EngineStatus> status() async => EngineStatus(
    running: trip != null,
    shipmentId: trip,
    waiting: 2,
    heardAt: DateTime.utc(2026, 12, 22, 10),
    ended: ended,
    endedTrip: endedTrip,
  );

  @override
  Future<TripHealth> health() async => now;
  @override
  Future<void> askBackground() async {}
  @override
  Future<void> openNotices() async {}
  @override
  Future<void> openApp() async {}
}

class _Phone {
  _Phone(this.time) {
    unawaited(signedInSession(['TRAN']).then((a) => auth = a));
    time.flushMicrotasks();
    tracker = _tracker();
  }

  final FakeAsync time;
  final service = _Service();
  final gps = FakePositions();
  late final AuthSession auth;
  late TripTracker tracker;

  TripTracker _tracker() => TripTracker(
    auth: auth,
    baseUrl: 'https://base.traceagro.test',
    source: gps,
    engine: service,
    client: MockClient((_) async => http.Response('{}', 500)),
  );

  void run(Future<void> Function() action) {
    unawaited(action());
    time.flushMicrotasks();
  }

  void reopen() {
    tracker.dispose();
    time.flushMicrotasks();
    tracker = _tracker();
    run(tracker.resume);
  }

  String? wanted() {
    late SharedPreferences prefs;
    run(() async => prefs = await SharedPreferences.getInstance());
    return prefs.getString(TripTracker.onKey(auth.identity.actorId));
  }
}

void _on(String name, void Function(_Phone phone) body) => test(name, () {
  SharedPreferences.setMockInitialValues({});
  fakeAsync((time) => body(_Phone(time)));
});

void main() {
  _on('com serviço próprio, o app não lê o GPS: só ele coleta', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    expect(phone.service.trip, 'ship-1');
    expect(phone.gps.watching, isFalse);
    expect(phone.tracker.waiting, 2);
  });

  _on('fechar e reabrir o app não derruba o serviço nem duplica', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    phone.tracker.dispose();
    phone.time.flushMicrotasks();
    expect(phone.service.trip, 'ship-1');
    phone.tracker = phone._tracker();
    phone.run(phone.tracker.resume);
    expect(phone.service.trip, 'ship-1');
    expect(phone.tracker.activeShipmentId, 'ship-1');
    expect(phone.gps.watching, isFalse);
  });

  _on('parado pelo aviso, reabrir não religa', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    phone.service.endsAlone('user');
    phone.reopen();
    expect(phone.service.trip, isNull);
    expect(phone.tracker.activeShipmentId, isNull);
    expect(phone.wanted(), isNull);
  });

  _on('viagem encerrada com o app aberto apaga a vontade', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    phone.service.endsAlone('closed');
    phone.time.elapse(const Duration(seconds: 31));
    phone.time.flushMicrotasks();
    expect(phone.tracker.activeShipmentId, isNull);
    expect(phone.wanted(), isNull);
  });

  _on('viagem que saiu da lista para o serviço', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    phone.run(() => phone.tracker.follow({'ship-2'}));
    expect(phone.service.trip, isNull);
    expect(phone.service.flushes, greaterThan(0));
  });

  _on('trocar de viagem troca a do serviço', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    phone.run(() => phone.tracker.turnOn('ship-2'));
    expect(phone.service.trip, 'ship-2');
  });

  _on('desligar o rastreio fica anotado', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    phone.run(phone.tracker.turnOff);
    expect(phone.service.notes, ['ship-1 TRACKING_OFF']);
  });

  _on('sair no meio da viagem anota, para e manda antes', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    phone.run(() => phone.tracker.leaving('ship-1'));
    expect(phone.service.notes, ['ship-1 LOGOUT']);
    expect(phone.service.trip, isNull);
    expect(phone.service.flushes, greaterThan(0));
  });

  _on('sair sem nunca ter ligado o rastreio também avisa', (phone) {
    phone.run(() => phone.tracker.leaving('ship-1'));
    expect(phone.service.notes, ['ship-1 LOGOUT']);
    expect(phone.service.flushes, greaterThan(0));
  });

  _on('sair da conta para o serviço', (phone) {
    phone.run(() => phone.tracker.turnOn('ship-1'));
    phone.run(phone.auth.logout);
    expect(phone.service.trip, isNull);
  });

  _on('falta "o tempo todo": a tela fica sabendo e o rastreio segue', (phone) {
    phone.service.now = const TripHealth(background: false);
    phone.run(() => phone.tracker.turnOn('ship-1'));
    expect(phone.tracker.health!.background, isFalse);
    expect(phone.service.trip, 'ship-1');
  });
}
