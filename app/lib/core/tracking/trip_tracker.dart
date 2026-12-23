import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_map/traceagro_map.dart' show GeoPoint, Geodesy;

import '../auth/auth_session.dart';
import 'position_source.dart';
import 'trip_engine.dart';

/// O que o servidor respondeu a um envio de posições.
enum _Answer {
  sent,

  /// A viagem acabou; o que restou ainda pode ir.
  closed,

  /// A viagem não é mais desta pessoa.
  gone,

  /// Sem internet, acesso recusado ou servidor fora: tenta depois.
  failed,
}

/// O celular do motorista como rastreador: enquanto a viagem está aberta e a
/// pessoa deixou ligado, manda onde o caminhão está; sem internet guarda e
/// manda depois.
///
/// No Android quem coleta, guarda e envia é o [TripEngine], que segue com o app
/// fechado; aqui ficam a vontade da pessoa e o que a tela mostra. Nunca os dois:
/// seriam pontos em dobro.
///
/// Fila própria, por pessoa e por viagem, separada do `Outbox`: ponto de GPS
/// não é fato assinado, não tem ordem obrigatória e pode ser raleado.
/// Coordenada é dado sensível (AGENTS §3.6): nunca vai para log.
class TripTracker extends ChangeNotifier {
  TripTracker({
    required this.auth,
    required this.baseUrl,
    this.source = const DevicePositionSource(),
    this.onUnauthorized,
    DateTime Function()? clock,
    http.Client? client,
    TripEngine? engine,
  }) : engine =
           engine ??
           (source is DevicePositionSource &&
                   !kIsWeb &&
                   defaultTargetPlatform == TargetPlatform.android
               ? const NativeTripEngine()
               : null),
       _clock = clock ?? DateTime.now,
       _client = client ?? http.Client(),
       _ownsClient = client == null {
    auth.addListener(_followAuth);
  }

  static const maxPoints = 5000;
  static const batchSize = 100;

  /// Parado, ainda dá sinal de vida: o site chama de "ao vivo" até 5 minutos.
  static const heartbeat = Duration(seconds: 210);
  static const _silence = Duration(minutes: 5);
  static const _retryAfter = Duration(minutes: 1);
  static const _minMove = 50.0;
  static const _maxWait = Duration(minutes: 2);

  final AuthSession auth;
  final String baseUrl;
  final PositionSource source;
  final TripEngine? engine;

  TripHealth? _health;

  /// O que falta para aguentar o app fechado; nulo onde não há serviço próprio.
  TripHealth? get health => _health;

  int _waitingThere = 0;
  final void Function(http.Response response)? onUnauthorized;

  /// O servidor respondeu sem guardar nada, com a viagem aberta: a organização
  /// pode ter acabado de desligar o rastreio. Quem lê a regra confere.
  VoidCallback? onNothingSaved;
  final DateTime Function() _clock;
  final http.Client _client;
  final bool _ownsClient;

  static String onKey(String actorId) => 'traceagro.track.on.v1.$actorId';
  static String queueKey(String actorId, String shipmentId) =>
      '${_queuePrefix(actorId)}$shipmentId';
  static String sentKey(String actorId, String shipmentId) =>
      'traceagro.track.sent.v1.$actorId.$shipmentId';
  static String _queuePrefix(String actorId) =>
      'traceagro.track.queue.v1.$actorId.';

  Duration _interval = const Duration(seconds: 30);
  bool _allowed = true;

  /// A organização pode desligar o rastreio (`tracking.enabled`).
  bool get allowed => _allowed;

  String? _actorId;
  String? _shipmentId;
  bool _on = false;

  /// Viagem que está mandando a posição agora.
  String? get activeShipmentId => _on ? _shipmentId : null;

  TrackingBlock? _block;
  String? _blockTrip;

  /// O que falta para [shipmentId] mandar a posição.
  TrackingBlock? blockOf(String shipmentId) =>
      _blockTrip == shipmentId ? _block : null;

  List<TripPoint> _points = [];

  /// Pontos guardados esperando internet.
  int get waiting => _points.length + _waitingThere;

  bool _failing = false;

  /// A última tentativa de mandar não deu certo.
  bool get failing => _failing;

  DateTime? _lastSentAt;
  DateTime? get lastSentAt => _lastSentAt;

  StreamSubscription<TripPoint>? _watching;
  Duration? _watchedInterval;
  DateTime? _watchedAt;
  DateTime? _heardAt;
  bool _saidSearching = false;

  /// Ligado, mas o GPS não diz nada: parado ele também dá sinal, então silêncio
  /// é falta de posição, e a fazenda não está vendo o caminhão.
  bool get searching {
    final heard = _heardAt;
    return _on && (heard == null || _clock().difference(heard) > _silence);
  }

  Timer? _timer;
  TripPoint? _last;

  /// Muda quando troca a pessoa ou a viagem: resposta que chega depois é da
  /// anterior e não mexe nesta fila.
  int _life = 0;
  bool _sending = false;
  final _draining = <String>{};
  int _failures = 0;
  DateTime? _nextTry;
  bool _disposed = false;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  /// Regra do rastreio, como a API mandou.
  ///
  /// Desligado pela organização não é viagem encerrada: o servidor responde que
  /// ela segue aberta e não guarda nada, então o que sobrou também não serve.
  Future<void> configure({
    required bool enabled,
    required int intervalSeconds,
  }) async {
    _interval = Duration(seconds: intervalSeconds.clamp(10, 600));
    if (enabled == _allowed) return;
    _allowed = enabled;
    final actor = _actorId;
    final shipmentId = _shipmentId;
    if (!enabled && actor != null && shipmentId != null) {
      await _end(actor, shipmentId, keep: false);
    }
    _notify();
  }

  /// A pessoa tocou em ligar: pede a permissão e começa.
  Future<void> turnOn(String shipmentId) async {
    final actor = auth.identity.actorId;
    if (!auth.isAuthenticated || !_allowed) return;
    final block = await source.ready(ask: true);
    if (_disposed || !_is(actor) || !_allowed) return;
    // Guarda a vontade mesmo impedido: resolvido nos ajustes do celular, o
    // rastreio liga sozinho na volta.
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(onKey(actor), shipmentId);
    await _open(actor, shipmentId);
    if (!_isOpen(actor, shipmentId) || !_allowed) return;
    _setBlock(block, shipmentId);
    if (block == null) {
      _begin();
    } else {
      _notify();
    }
  }

  /// A pessoa desligou. O caminho já feito ainda vai.
  Future<void> turnOff() async {
    final actor = _actorId;
    final shipmentId = _shipmentId;
    if (actor == null || shipmentId == null) return _halt();
    await engine?.note(shipmentId, 'TRACKING_OFF', baseUrl: baseUrl);
    await _end(actor, shipmentId);
    unawaited(engine?.flush());
    unawaited(_drain(actor, shipmentId));
  }

  /// Vai sair da conta com [shipmentId] aberta: anota, para de coletar e tenta
  /// mandar antes de a sessão acabar. Sem internet, sobe quando a mesma pessoa
  /// entrar de novo.
  Future<void> leaving(String shipmentId) async {
    await engine?.note(shipmentId, 'LOGOUT', baseUrl: baseUrl);
    if (_actorId != null) await _end(_actorId!, shipmentId);
    await engine?.stop(null);
    await engine?.flush().timeout(const Duration(seconds: 6), onTimeout: () {});
  }

  /// O app apareceu na tela: retoma o que estava ligado. Só daqui o Android
  /// deixa começar o serviço de localização, por isso nada recomeça sozinho
  /// em segundo plano. Nunca abre o pedido de permissão.
  Future<void> resume() async {
    if (!auth.isAuthenticated || !_allowed) return;
    final actor = auth.identity.actorId;
    final prefs = await SharedPreferences.getInstance();
    await _heedEngine(actor);
    final shipmentId = prefs.getString(onKey(actor));
    // Nada ligado: serviço que tenha sobrado de antes para, e a fila sobe.
    if (shipmentId == null) {
      await engine?.stop(null);
      await engine?.flush();
      return;
    }
    if (_disposed || !_is(actor)) return;
    final block = await source.ready(ask: false);
    if (_disposed || !_is(actor) || !_allowed) return;
    // Desligou enquanto o sistema respondia.
    if (prefs.getString(onKey(actor)) != shipmentId) return;
    _setBlock(block, shipmentId);
    await _open(actor, shipmentId);
    if (!_isOpen(actor, shipmentId) || !_allowed) return;
    if (block == null) {
      // Pedido ao GPS que ficou mudo: só com o app na tela dá para refazer.
      final since = _watchedAt;
      final mute =
          searching &&
          since != null &&
          _clock().difference(since) > _retryAfter;
      if (_watching != null && (_watchedInterval != _interval || mute)) {
        await _stopWatching();
        if (!_isOpen(actor, shipmentId) || !_allowed) return;
      }
      _begin();
    }
    _notify();
    await _send(force: true);
  }

  /// Lista de viagens abertas que acabou de chegar do servidor: a que saiu
  /// dela terminou (chegou, foi cancelada ou passou para outra pessoa). Para de
  /// coletar e manda o que restou, que o servidor ainda aceita.
  Future<void> follow(Set<String> openTrips) async {
    if (!auth.isAuthenticated) return;
    final actor = auth.identity.actorId;
    final prefs = await SharedPreferences.getInstance();
    if (_disposed || !_is(actor)) return;
    final on = prefs.getString(onKey(actor));
    if (on != null && !openTrips.contains(on)) await _end(actor, on);
    // Ligado mas impedido (GPS, permissão): não há relógio mandando a fila.
    if (!_on) unawaited(_send(force: true));
    await engine?.flush();
    final prefix = _queuePrefix(actor);
    for (final key in prefs.getKeys().toList()) {
      if (key.startsWith(prefix)) {
        await _drain(actor, key.substring(prefix.length));
      }
    }
  }

  Future<void> openSettings(TrackingBlock block) => source.openSettings(block);

  bool _is(String actor) =>
      auth.isAuthenticated && auth.identity.actorId == actor;

  bool _isOpen(String actor, String shipmentId) =>
      !_disposed &&
      _is(actor) &&
      _actorId == actor &&
      _shipmentId == shipmentId;

  void _setBlock(TrackingBlock? block, String shipmentId) {
    _block = block;
    _blockTrip = block == null ? null : shipmentId;
  }

  /// Põe na memória a fila de [actor] em [shipmentId].
  Future<void> _open(String actor, String shipmentId) async {
    if (_actorId == actor && _shipmentId == shipmentId) return;
    await _halt();
    if (!_is(actor)) return;
    _life++;
    _actorId = actor;
    _shipmentId = shipmentId;
    _points = [];
    _last = null;
    _failures = 0;
    _failing = false;
    _nextTry = null;
    _lastSentAt = null;
    _heardAt = null;
    final prefs = await SharedPreferences.getInstance();
    if (_actorId != actor || _shipmentId != shipmentId) return;
    _points = _unpack(prefs.getString(queueKey(actor, shipmentId)));
    // O app reaberto ainda sabe quando a posição saiu pela última vez.
    _lastSentAt = DateTime.tryParse(
      prefs.getString(sentKey(actor, shipmentId)) ?? '',
    );
  }

  void _begin() {
    _on = true;
    final engine = this.engine;
    if (engine != null) {
      _watchedAt ??= _clock();
      unawaited(
        engine
            .start(
              actorId: _actorId!,
              shipmentId: _shipmentId!,
              interval: _interval,
              baseUrl: baseUrl,
            )
            .then((_) => _poll()),
      );
    } else if (_watching == null) {
      _watchedInterval = _interval;
      _watchedAt = _clock();
      _watching = source
          .watch(_interval)
          .listen(
            _onPoint,
            // GPS desligado no meio do caminho: a inscrição fica, porque em
            // segundo plano o Android não deixa abrir outra.
            onError: (_) => unawaited(_check()),
            onDone: () => _watching = null,
          );
    }
    _timer ??= Timer.periodic(_interval, (_) {
      unawaited(_check());
      unawaited(_poll());
      unawaited(_send());
      if (searching != _saidSearching) {
        _saidSearching = searching;
        _notify();
      }
    });
    _notify();
  }

  /// O serviço desligou uma viagem sozinho (chegada, outra pessoa, botão do
  /// aviso): a vontade guardada aqui acompanha, senão ela religaria.
  Future<void> _heedEngine(String actor) async {
    final engine = this.engine;
    if (engine == null) return;
    final status = await engine.status();
    final trip = status.endedTrip;
    if (trip == null || status.ended == null || !_is(actor)) return;
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getString(onKey(actor)) == trip) await _end(actor, trip);
  }

  /// Traz para a tela o que o serviço está fazendo.
  Future<void> _poll() async {
    final engine = this.engine;
    final actor = _actorId;
    final shipmentId = _shipmentId;
    final life = _life;
    if (engine == null || actor == null || shipmentId == null || !_on) return;
    final status = await engine.status();
    final health = await engine.health();
    if (life != _life || _disposed) return;
    if (status.endedTrip == shipmentId && status.ended != null) {
      await _end(actor, shipmentId);
      return;
    }
    _health = health;
    _waitingThere = status.waiting;
    _failing = status.failing;
    _heardAt = status.heardAt;
    _lastSentAt = status.sentAt ?? _lastSentAt;
    _saidSearching = searching;
    _notify();
  }

  Future<void> askBackground() async => engine?.askBackground();
  Future<void> openNotices() async => engine?.openNotices();
  Future<void> openAppSettings() async => engine?.openApp();

  Future<void> _check() async {
    final life = _life;
    final shipmentId = _shipmentId;
    if (!_on || shipmentId == null) return;
    final block = await source.ready(ask: false);
    if (life != _life || !_on || block == _block) return;
    _setBlock(block, shipmentId);
    _notify();
  }

  void _onPoint(TripPoint point) {
    if (!_on) return;
    final found = searching;
    _heardAt = _clock();
    _saidSearching = false;
    if (found) _notify();
    if (_block != null) {
      _setBlock(null, _shipmentId!);
      _notify();
    }
    if (_worthKeeping(point)) {
      _last = point;
      _points.add(point);
      if (_points.length > maxPoints) _thin();
      unawaited(_save());
      _notify();
    }
    unawaited(_send());
  }

  bool _worthKeeping(TripPoint point) {
    final last = _last ?? _points.lastOrNull;
    if (last == null) return true;
    final gap = point.recordedAt.difference(last.recordedAt);
    // Relógio corrigido no caminho: o ponto de antes ficou no futuro.
    if (gap < const Duration(minutes: -10)) return true;
    // Uns segundos de folga: o GPS não acerta o intervalo em cheio.
    if (gap < _interval - const Duration(seconds: 3)) return false;
    // Precisão ruim balança o ponto sem o caminhão sair do lugar.
    final noise = math.max(_minMove, point.accuracyM ?? 0);
    return gap >= heartbeat ||
        Geodesy.distanceMeters(
              GeoPoint(last.lat, last.lon),
              GeoPoint(point.lat, point.lon),
            ) >=
            noise;
  }

  /// Passou do limite: tira um sim, um não da metade mais antiga. O caminho
  /// inteiro continua, com menos detalhe no começo.
  void _thin() {
    final old = _points.length ~/ 2;
    _points = [
      for (final (i, p) in _points.indexed)
        if (i >= old || i.isEven) p,
    ];
  }

  Future<void> _save() async {
    final actor = _actorId;
    final shipmentId = _shipmentId;
    if (actor == null || shipmentId == null) return;
    final points = _points;
    await _store(
      await SharedPreferences.getInstance(),
      queueKey(actor, shipmentId),
      points,
    );
  }

  static Future<void> _store(
    SharedPreferences prefs,
    String key,
    List<TripPoint> points,
  ) => points.isEmpty
      ? prefs.remove(key)
      : prefs.setString(key, jsonEncode([for (final p in points) p.pack()]));

  static List<TripPoint> _unpack(String? raw) {
    if (raw == null) return [];
    try {
      return [
        for (final p in jsonDecode(raw) as List) TripPoint.unpack(p as List),
      ];
    } catch (_) {
      // Fila guardada com defeito: começa vazia, a viagem continua.
      return [];
    }
  }

  /// Manda a fila da viagem que está ligada.
  Future<void> _send({bool force = false}) async {
    final wait = _nextTry;
    if (_sending || _points.isEmpty || _disposed || !auth.isAuthenticated) {
      return;
    }
    if (!force && wait != null && _clock().isBefore(wait)) return;
    _sending = true;
    final life = _life;
    final actor = _actorId!;
    final shipmentId = _shipmentId!;
    try {
      final answer = await _upload(
        shipmentId,
        queue: () => _points,
        drop: (times) {
          _points = _without(_points, times);
          unawaited(_save());
        },
        alive: () => life == _life && !_disposed,
        onSent: () {
          _failures = 0;
          _failing = false;
          _nextTry = null;
          _lastSentAt = _clock();
          unawaited(_rememberSent(actor, shipmentId, _lastSentAt!));
          _notify();
        },
      );
      if (life != _life || _disposed) return;
      switch (answer) {
        case _Answer.sent:
          _failures = 0;
          _failing = false;
          _nextTry = null;
          _notify();
        case _Answer.failed:
          _failed();
        case _Answer.closed:
          await _end(actor, shipmentId);
          await _drain(actor, shipmentId);
        case _Answer.gone:
          await _end(actor, shipmentId, keep: false);
      }
    } finally {
      _sending = false;
    }
  }

  Future<void> _rememberSent(
    String actor,
    String shipmentId,
    DateTime at,
  ) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      sentKey(actor, shipmentId),
      at.toUtc().toIso8601String(),
    );
  }

  /// Manda o que ficou guardado de uma viagem que não está ligada: terminou, ou
  /// a pessoa desligou. Só apaga o que o servidor respondeu.
  Future<void> _drain(String actor, String shipmentId) async {
    final key = queueKey(actor, shipmentId);
    if (_shipmentId == shipmentId || !_draining.add(key)) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      // Lê de novo a cada volta: a viagem pode ter sido religada no meio.
      List<TripPoint> stored() => _unpack(prefs.getString(key));
      if (stored().isEmpty) {
        await prefs.remove(key);
        return;
      }
      final answer = await _upload(
        shipmentId,
        queue: stored,
        drop: (times) =>
            unawaited(_store(prefs, key, _without(stored(), times))),
        alive: () => !_disposed && _is(actor) && _shipmentId != shipmentId,
      );
      if (answer == _Answer.gone && _shipmentId != shipmentId) {
        await prefs.remove(key);
      }
    } finally {
      _draining.remove(key);
    }
  }

  /// Manda [queue] em lotes até acabar. Continua depois de a viagem encerrar:
  /// o caminho de antes da chegada ainda é aceito.
  Future<_Answer> _upload(
    String shipmentId, {
    required List<TripPoint> Function() queue,
    required void Function(Set<DateTime> times) drop,
    required bool Function() alive,
    VoidCallback? onSent,
  }) async {
    var size = batchSize;
    try {
      while (alive()) {
        final batch = queue().take(size).toList();
        if (batch.isEmpty) return _Answer.sent;
        final res = await _client
            .post(
              Uri.parse('$baseUrl/v1/shipments/$shipmentId/positions'),
              headers: {'content-type': 'application/json', ...auth.headers},
              body: jsonEncode({
                'points': [for (final p in batch) p.toJson()],
              }),
            )
            .timeout(const Duration(seconds: 20));
        if (!alive()) return _Answer.failed;
        // Pela hora do ponto, e não pela posição na fila: ela pode ter sido
        // raleada com o pedido no caminho.
        final times = {for (final p in batch) p.recordedAt};
        if (res.statusCode == 404) return _Answer.gone;
        if (res.statusCode == 400 || res.statusCode == 422) {
          // Um ponto que o servidor não aceita não pode segurar os outros:
          // o lote diminui até sobrar só ele, que sai da fila.
          if (batch.length > 1) {
            size = batch.length ~/ 2;
          } else {
            drop(times);
            size = batchSize;
          }
          continue;
        }
        if (res.statusCode != 200 && res.statusCode != 201) {
          auth.noticeRefusal(res);
          if (res.statusCode == 401) onUnauthorized?.call(res);
          return _Answer.failed;
        }
        final data = (jsonDecode(res.body) as Map)['data'] as Map;
        // Repetido também sai: o servidor já tem.
        drop(times);
        size = batchSize;
        if (data['tripOpen'] == false) {
          if (onSent != null) return _Answer.closed;
        } else if (data['saved'] == 0) {
          onNothingSaved?.call();
        } else {
          onSent?.call();
        }
      }
      return _Answer.failed;
    } catch (_) {
      return _Answer.failed;
    }
  }

  static List<TripPoint> _without(
    List<TripPoint> points,
    Set<DateTime> times,
  ) => [
    for (final p in points)
      if (!times.contains(p.recordedAt)) p,
  ];

  void _failed() {
    final wait = _interval * math.pow(2, math.min(_failures, 4)).toInt();
    _failures++;
    _failing = true;
    _nextTry = _clock().add(wait > _maxWait ? _maxWait : wait);
    _notify();
  }

  /// Para de coletar em [shipmentId]. Com [keep], a fila continua guardada
  /// para [_drain] mandar.
  Future<void> _end(String actor, String shipmentId, {bool keep = true}) async {
    if (_actorId == actor && _shipmentId == shipmentId) {
      await _save();
      await _halt();
      if (_actorId == actor && _shipmentId == shipmentId) _forget();
    }
    await engine?.stop(shipmentId);
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getString(onKey(actor)) == shipmentId) {
      await prefs.remove(onKey(actor));
    }
    if (!keep) await prefs.remove(queueKey(actor, shipmentId));
    _notify();
  }

  void _forget() {
    _life++;
    _actorId = null;
    _shipmentId = null;
    _points = [];
    _last = null;
    _block = null;
    _blockTrip = null;
    _failing = false;
    _failures = 0;
    _nextTry = null;
    _lastSentAt = null;
    _heardAt = null;
    _waitingThere = 0;
    _watchedAt = null;
  }

  Future<void> _halt() async {
    _on = false;
    _timer?.cancel();
    _timer = null;
    await _stopWatching();
  }

  Future<void> _stopWatching() async {
    final watching = _watching;
    _watching = null;
    await watching?.cancel();
  }

  /// Saiu da conta ou entrou outra pessoa: para na hora. Os pontos guardados
  /// são de quem dirigia e só saem com ele de volta.
  void _followAuth() {
    // Aberto já sem sessão: o serviço que sobrou de antes não pode seguir.
    if (auth.initialized && !auth.isAuthenticated) {
      unawaited(engine?.stop(null));
    }
    final actor = _actorId;
    if (actor == null || _is(actor)) return;
    unawaited(engine?.stop(null));
    unawaited(_halt());
    _forget();
    unawaited(
      SharedPreferences.getInstance().then((p) => p.remove(onKey(actor))),
    );
    _notify();
  }

  @override
  void dispose() {
    _disposed = true;
    auth.removeListener(_followAuth);
    unawaited(_halt());
    if (_ownsClient) _client.close();
    super.dispose();
  }
}
