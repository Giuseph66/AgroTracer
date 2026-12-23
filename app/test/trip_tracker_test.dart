import 'dart:async';
import 'dart:convert';

import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/tracking/position_source.dart';
import 'package:traceagro_app/core/tracking/trip_tracker.dart';

import 'support/fake_positions.dart';
import 'support/test_session.dart';

/// Servidor das posições: guarda por hora do ponto, como a chave do banco.
class _Server {
  bool offline = false;
  bool tripOpen = true;

  /// A organização desligou o rastreio: responde aberta e não guarda.
  bool disabled = false;
  int status = 200;

  /// Hora de um ponto que o servidor nunca aceita.
  String? poison;
  final saved = <String, Set<String>>{};
  final batches = <int>[];
  Completer<void>? hold;

  Set<String> on(String trip) => saved[trip] ?? const {};

  late final client = MockClient((request) async {
    final trip = request.url.pathSegments[2];
    final points = (jsonDecode(request.body) as Map)['points'] as List;
    final times = [for (final p in points) (p as Map)['recordedAt'] as String];
    await hold?.future;
    if (offline) throw http.ClientException('Failed to fetch');
    if (status != 200) return http.Response('{}', status);
    if (times.contains(poison)) return http.Response('{}', 400);
    batches.add(times.length);
    // Encerrada, ainda aceita o caminho de antes da chegada.
    if (!disabled) (saved[trip] ??= {}).addAll(times);
    return http.Response(
      jsonEncode({
        'data': {'saved': disabled ? 0 : times.length, 'tripOpen': tripOpen},
      }),
      200,
    );
  });
}

const _interval = Duration(seconds: 30);

/// Um aparelho com motorista dentro; o relógio é o do [FakeAsync].
class _Phone {
  _Phone(this.time, {String actor = 'actor-1', _Server? server})
    : server = server ?? _Server() {
    unawaited(signedInSession(['TRAN'], actorId: actor).then((a) => auth = a));
    time.flushMicrotasks();
    tracker = _tracker();
  }

  final FakeAsync time;
  final _Server server;
  final gps = FakePositions();
  late final AuthSession auth;
  late TripTracker tracker;

  static final start = DateTime.utc(2026, 12, 22, 10);
  DateTime get now => start.add(time.elapsed);
  double _lat = -17;

  TripTracker _tracker() => TripTracker(
    auth: auth,
    baseUrl: 'https://base.traceagro.test',
    source: gps,
    clock: () => now,
    client: server.client,
  );

  /// O app foi fechado e aberto: só vale o que estava guardado.
  void reopen() {
    tracker.dispose();
    time.flushMicrotasks();
    tracker = _tracker();
  }

  void run(Future<void> Function() action) {
    unawaited(action());
    time.flushMicrotasks();
  }

  void turnOn([String trip = 'ship-1']) => run(() => tracker.turnOn(trip));

  /// Um ponto a cada intervalo; [moving] anda uns 500 metros.
  void drive(int points, {bool moving = true}) {
    for (var i = 0; i < points; i++) {
      time.elapse(_interval);
      if (moving) _lat += .005;
      gps.emit(TripPoint(lat: _lat, lon: -51, recordedAt: now));
      time.flushMicrotasks();
    }
  }

  List<dynamic> stored(String actor, String trip) {
    late SharedPreferences prefs;
    run(() async => prefs = await SharedPreferences.getInstance());
    final raw = prefs.getString(TripTracker.queueKey(actor, trip));
    return raw == null ? const [] : jsonDecode(raw) as List;
  }
}

void _on(String name, void Function(FakeAsync time) body) => test(name, () {
  SharedPreferences.setMockInitialValues({});
  fakeAsync(body);
});

void main() {
  _on('com internet, cada ponto sobe e nada fica guardado', (time) {
    final phone = _Phone(time)..turnOn();
    expect(phone.tracker.activeShipmentId, 'ship-1');
    phone.drive(3);
    expect(phone.server.on('ship-1'), hasLength(3));
    expect(phone.tracker.waiting, 0);
    expect(phone.tracker.lastSentAt, isNotNull);
    expect(phone.stored('actor-1', 'ship-1'), isEmpty);
    phone.tracker.dispose();
  });

  _on('GPS mudo não passa por rastreio funcionando, e refaz o pedido', (time) {
    final phone = _Phone(time)..turnOn();
    expect(phone.tracker.searching, isTrue);
    phone.drive(1);
    expect(phone.tracker.searching, isFalse);
    // Parado, o GPS continua falando: não é silêncio.
    phone.drive(20, moving: false);
    expect(phone.tracker.searching, isFalse);
    var told = 0;
    phone.tracker.addListener(() => told++);
    time.elapse(const Duration(minutes: 6));
    expect(phone.tracker.searching, isTrue);
    expect(told, greaterThan(0), reason: 'a tela precisa saber');
    final before = phone.gps.requests;
    phone.run(phone.tracker.resume);
    expect(phone.gps.requests, before + 1);
    phone.drive(1);
    expect(phone.tracker.searching, isFalse);
    phone.run(phone.tracker.resume);
    expect(phone.gps.requests, before + 1, reason: 'funcionando não se mexe');
    phone.tracker.dispose();
  });

  _on('sem rede guarda no aparelho e manda depois, em lotes de até 100', (
    time,
  ) {
    final phone = _Phone(time)..turnOn();
    phone.server.offline = true;
    phone.drive(230);
    expect(phone.tracker.waiting, 230);
    expect(phone.tracker.failing, isTrue);
    expect(phone.stored('actor-1', 'ship-1'), hasLength(230));

    phone.server.offline = false;
    // Dentro do teto da espera entre tentativas.
    time.elapse(const Duration(minutes: 3));
    expect(phone.server.on('ship-1'), hasLength(230));
    expect(phone.server.batches, [100, 100, 30]);
    expect(phone.tracker.waiting, 0);
    expect(phone.tracker.failing, isFalse);
    phone.tracker.dispose();
  });

  _on('sem rede não insiste a cada ponto', (time) {
    final phone = _Phone(time)..turnOn();
    var tries = 0;
    phone.server.offline = true;
    phone.tracker.addListener(() => tries++);
    phone.drive(40);
    // 40 pontos em 20 minutos: 40 avisos de ponto e bem menos tentativas.
    expect(tries - 40, lessThan(16));
    phone.tracker.dispose();
  });

  _on('parado manda menos, mas não some', (time) {
    final phone = _Phone(time)..turnOn();
    phone.drive(40, moving: false); // 20 minutos
    expect(phone.server.on('ship-1').length, inInclusiveRange(5, 7));
    final times = phone.server.on('ship-1').map(DateTime.parse).toList();
    for (var i = 1; i < times.length; i++) {
      expect(
        times[i].difference(times[i - 1]),
        lessThan(const Duration(minutes: 5)),
      );
    }
    phone.tracker.dispose();
  });

  _on('no limite raleia os mais antigos e fica com o fim inteiro', (time) {
    final phone = _Phone(time)..turnOn();
    phone.server.offline = true;
    phone.drive(TripTracker.maxPoints + 1);
    final kept = phone.stored('actor-1', 'ship-1');
    expect(kept.length, lessThanOrEqualTo(TripTracker.maxPoints));
    expect(kept.length, greaterThan(TripTracker.maxPoints * .7));
    DateTime at(int i) => TripPoint.unpack(kept[i] as List).recordedAt;
    // O primeiro ponto (de onde saiu) e o último continuam.
    expect(at(0), _Phone.start.add(_interval));
    expect(at(kept.length - 1), phone.now);
    expect(at(1).difference(at(0)), _interval * 2);
    expect(at(kept.length - 1).difference(at(kept.length - 2)), _interval);
    phone.tracker.dispose();
  });

  _on('ponto que chega com o lote no caminho não se perde nem repete', (time) {
    final phone = _Phone(time)..turnOn();
    phone.server.hold = Completer();
    phone.drive(1);
    for (final i in [2, 3]) {
      phone.gps.emit(
        TripPoint(
          lat: -16.0 - i,
          lon: -51,
          recordedAt: _Phone.start.add(_interval * i),
        ),
      );
    }
    time.flushMicrotasks();
    expect(phone.server.batches, isEmpty);
    phone.server.hold!.complete();
    phone.server.hold = null;
    time.flushMicrotasks();
    expect(phone.server.on('ship-1'), hasLength(3));
    // Um ponto de cada vez, sem mandar de novo o que já foi.
    expect(phone.server.batches, [1, 2]);
    phone.tracker.dispose();
  });

  _on('resposta perdida: reenvia o mesmo ponto com a mesma hora', (time) {
    final phone = _Phone(time)..turnOn();
    phone.server.status = 502;
    phone.drive(2);
    phone.server.status = 200;
    phone.reopen();
    phone.run(() => phone.tracker.resume());
    expect(phone.server.on('ship-1'), {
      for (final i in [1, 2]) _Phone.start.add(_interval * i).toIso8601String(),
    });
    phone.tracker.dispose();
  });

  _on('um ponto recusado não segura os outros', (time) {
    final phone = _Phone(time)..turnOn();
    phone.server
      ..offline = true
      ..poison = _Phone.start.add(_interval * 4).toIso8601String();
    phone.drive(9);
    phone.server.offline = false;
    time.elapse(const Duration(minutes: 3));
    expect(phone.server.on('ship-1'), hasLength(8));
    expect(phone.tracker.waiting, 0);
    phone.tracker.dispose();
  });

  _on('viagem encerrada no servidor: para, manda o que resta e só aí apaga', (
    time,
  ) {
    final phone = _Phone(time)..turnOn();
    phone.server.offline = true;
    phone.drive(250);
    phone.server
      ..offline = false
      ..tripOpen = false;
    time.elapse(const Duration(minutes: 3));
    expect(phone.tracker.activeShipmentId, isNull);
    expect(phone.gps.watching, isFalse);
    expect(phone.server.batches, [100, 100, 50]);
    expect(phone.server.on('ship-1'), hasLength(250));
    expect(phone.stored('actor-1', 'ship-1'), isEmpty);
    // E não volta ao reabrir.
    phone.reopen();
    phone.run(() => phone.tracker.resume());
    expect(phone.gps.watching, isFalse);
    phone.tracker.dispose();
  });

  _on('viagem que saiu da lista para; o resto vai mesmo se o sinal cair', (
    time,
  ) {
    final phone = _Phone(time)..turnOn();
    phone.run(() => phone.tracker.follow({'ship-1', 'ship-2'}));
    expect(phone.gps.watching, isTrue);
    phone.server.offline = true;
    phone.drive(2);
    phone.run(() => phone.tracker.follow({'ship-2'}));
    expect(phone.gps.watching, isFalse);
    expect(phone.stored('actor-1', 'ship-1'), hasLength(2));

    // Já em outra viagem, o que ficou da primeira ainda sobe.
    phone.server
      ..offline = false
      ..tripOpen = false;
    phone.turnOn('ship-2');
    phone.run(() => phone.tracker.follow({'ship-2'}));
    expect(phone.server.on('ship-1'), hasLength(2));
    expect(phone.server.on('ship-2'), isEmpty);
    expect(phone.stored('actor-1', 'ship-1'), isEmpty);
    expect(phone.tracker.activeShipmentId, 'ship-2');
    phone.tracker.dispose();
  });

  _on('viagem que não é mais da pessoa (404): para e descarta', (time) {
    final phone = _Phone(time)..turnOn();
    phone.server.status = 404;
    phone.drive(1);
    expect(phone.tracker.activeShipmentId, isNull);
    expect(phone.gps.watching, isFalse);
    expect(phone.stored('actor-1', 'ship-1'), isEmpty);
    phone.tracker.dispose();
  });

  for (final status in [401, 403, 500]) {
    _on('$status guarda e tenta depois', (time) {
      final phone = _Phone(time)..turnOn();
      phone.server.status = status;
      phone.drive(1);
      expect(phone.stored('actor-1', 'ship-1'), hasLength(1));
      phone.tracker.dispose();
    });
  }

  _on('desligar para, e o caminho já feito sobe quando der', (time) {
    final phone = _Phone(time)..turnOn();
    phone.server.offline = true;
    phone.drive(2);
    phone.run(() => phone.tracker.turnOff());
    expect(phone.gps.watching, isFalse);
    time.elapse(const Duration(hours: 1));
    expect(phone.stored('actor-1', 'ship-1'), hasLength(2));
    phone.reopen();
    phone.server.offline = false;
    phone.run(() => phone.tracker.resume());
    expect(phone.gps.watching, isFalse, reason: 'a pessoa desligou');
    phone.run(() => phone.tracker.follow({'ship-1'}));
    expect(phone.server.on('ship-1'), hasLength(2));
    phone.tracker.dispose();
  });

  _on('reabrir com o rastreio ligado retoma sozinho, sem pedir permissão', (
    time,
  ) {
    final phone = _Phone(time)..turnOn();
    phone.server.offline = true;
    phone.drive(2);
    phone.reopen();
    expect(phone.gps.watching, isFalse);
    phone.gps.asked = 0;
    phone.server.offline = false;
    phone.run(() => phone.tracker.resume());
    expect(phone.tracker.activeShipmentId, 'ship-1');
    expect(phone.gps.asked, 0);
    phone.drive(1);
    expect(phone.server.on('ship-1'), hasLength(3));
    phone.tracker.dispose();
  });

  _on('permissão "só uma vez" caiu: não liga e diz o motivo', (time) {
    final phone = _Phone(time)..turnOn();
    phone.reopen();
    phone.gps.block = TrackingBlock.denied;
    phone.run(() => phone.tracker.resume());
    expect(phone.tracker.activeShipmentId, isNull);
    expect(phone.tracker.blockOf('ship-1'), TrackingBlock.denied);
    // Resolveu e voltou para o app.
    phone.gps.block = null;
    phone.run(() => phone.tracker.resume());
    expect(phone.tracker.activeShipmentId, 'ship-1');
    expect(phone.tracker.blockOf('ship-1'), isNull);
    phone.tracker.dispose();
  });

  _on('impedido ao ligar: arrumou e voltou, liga; ou desiste', (time) {
    final phone = _Phone(time);
    phone.gps.block = TrackingBlock.gpsOff;
    phone.turnOn();
    expect(phone.gps.watching, isFalse);
    phone.run(() => phone.tracker.resume());
    expect(phone.tracker.blockOf('ship-1'), TrackingBlock.gpsOff);
    phone.gps.block = null;
    phone.run(() => phone.tracker.resume());
    expect(phone.gps.watching, isTrue);

    phone.run(() => phone.tracker.turnOff());
    phone.gps.block = TrackingBlock.gpsOff;
    phone.turnOn();
    phone.run(() => phone.tracker.turnOff());
    expect(phone.tracker.blockOf('ship-1'), isNull);
    phone.gps.block = null;
    phone.run(() => phone.tracker.resume());
    expect(phone.gps.watching, isFalse);
    phone.tracker.dispose();
  });

  _on('a regra "desligado" chega no meio da retomada: não coleta', (time) {
    final phone = _Phone(time)..turnOn();
    phone.reopen();
    final hold = phone.gps.hold = Completer();
    phone.run(() => phone.tracker.resume());
    phone.run(
      () => phone.tracker.configure(enabled: false, intervalSeconds: 30),
    );
    hold.complete();
    time.flushMicrotasks();
    expect(phone.gps.watching, isFalse);
    expect(phone.tracker.activeShipmentId, isNull);
    phone.run(() => phone.tracker.resume());
    expect(phone.gps.watching, isFalse);
    phone.tracker.dispose();
  });

  _on('GPS desligado no caminho avisa e volta quando religam', (time) {
    final phone = _Phone(time)..turnOn();
    phone.gps
      ..block = TrackingBlock.gpsOff
      ..fail();
    time.flushMicrotasks();
    expect(phone.tracker.blockOf('ship-1'), TrackingBlock.gpsOff);
    expect(phone.gps.watching, isTrue, reason: 'a inscrição fica');
    phone.gps.block = null;
    phone.drive(1);
    expect(phone.tracker.blockOf('ship-1'), isNull);
    expect(phone.server.on('ship-1'), hasLength(1));
    phone.tracker.dispose();
  });

  _on('outra pessoa no aparelho não manda nem vê os pontos da primeira', (
    time,
  ) {
    final phone = _Phone(time)..turnOn();
    phone.server.offline = true;
    phone.drive(3);
    phone.run(() => phone.auth.logout());
    expect(phone.tracker.activeShipmentId, isNull);
    expect(phone.gps.watching, isFalse);
    expect(phone.tracker.waiting, 0);
    phone.tracker.dispose();

    final other = _Phone(time, actor: 'actor-2', server: phone.server);
    other.server.offline = false;
    other.run(() => other.tracker.resume());
    expect(other.gps.watching, isFalse);
    other.turnOn('ship-1');
    other.drive(1);
    other.run(() => other.tracker.follow({'ship-1'}));
    expect(other.server.on('ship-1'), hasLength(1));
    other.tracker.dispose();

    // Os da primeira pessoa esperam por ela; e ela liga de novo.
    expect(other.stored('actor-1', 'ship-1'), hasLength(3));
    final back = _Phone(time, server: phone.server);
    back.run(() => back.tracker.resume());
    expect(back.gps.watching, isFalse);
    back.run(() => back.tracker.follow({'ship-1'}));
    expect(back.server.on('ship-1'), hasLength(4));
    back.tracker.dispose();
  });

  _on('resposta que chega depois de sair da conta não mexe em nada', (time) {
    final phone = _Phone(time)..turnOn();
    final hold = phone.server.hold = Completer();
    phone.drive(1);
    phone.run(() => phone.auth.logout());
    phone.server.tripOpen = false;
    hold.complete();
    time.flushMicrotasks();
    expect(phone.stored('actor-1', 'ship-1'), hasLength(1));
    phone.tracker.dispose();
  });

  _on('a organização desligou o rastreio: para, descarta e não liga', (time) {
    final phone = _Phone(time)..turnOn();
    var doubts = 0;
    phone.tracker.onNothingSaved = () => doubts++;
    phone.server.disabled = true;
    phone.drive(1);
    expect(doubts, 1, reason: 'aberta e nada guardado: confere a regra');
    expect(phone.tracker.activeShipmentId, 'ship-1', reason: 'não encerrou');

    phone.server.offline = true;
    phone.drive(2);
    phone.run(
      () => phone.tracker.configure(enabled: false, intervalSeconds: 30),
    );
    expect(phone.gps.watching, isFalse);
    expect(phone.stored('actor-1', 'ship-1'), isEmpty);
    phone.turnOn();
    expect(phone.tracker.activeShipmentId, isNull);
    phone.tracker.dispose();
  });

  _on('intervalo novo vale na próxima vez que o app aparece', (time) {
    final phone = _Phone(time)..turnOn();
    phone.run(
      () => phone.tracker.configure(enabled: true, intervalSeconds: 60),
    );
    phone.drive(4); // a cada 30 s
    expect(phone.server.on('ship-1'), hasLength(2));
    phone.run(() => phone.tracker.resume());
    expect(phone.gps.interval, const Duration(seconds: 60));
    expect(phone.gps.watching, isTrue);
    phone.tracker.dispose();
  });
}
