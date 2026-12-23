import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// O que o serviço do celular conta sobre o rastreio.
@immutable
class EngineStatus {
  const EngineStatus({
    this.running = false,
    this.shipmentId,
    this.waiting = 0,
    this.sentAt,
    this.heardAt,
    this.failing = false,
    this.ended,
    this.endedTrip,
  });

  final bool running;

  /// Viagem que o serviço está mandando; nulo = nenhuma.
  final String? shipmentId;
  final int waiting;
  final DateTime? sentAt;
  final DateTime? heardAt;
  final bool failing;

  /// Por que o serviço desligou sozinho a viagem [endedTrip]: `closed`, `gone`,
  /// `disabled`, `blocked` ou `user` (o botão do aviso).
  final String? ended;
  final String? endedTrip;
}

/// O que falta no celular para o rastreio aguentar o aplicativo fechado.
@immutable
class TripHealth {
  const TripHealth({
    this.background = true,
    this.notices = true,
    this.battery = true,
  });

  /// Local em "Permitir o tempo todo".
  final bool background;

  /// Avisos ligados: sem eles o botão de parar não aparece na barra.
  final bool notices;

  /// Fora da economia de bateria.
  final bool battery;

  bool get complete => background && notices && battery;

  @override
  bool operator ==(Object other) =>
      other is TripHealth &&
      other.background == background &&
      other.notices == notices &&
      other.battery == battery;

  @override
  int get hashCode => Object.hash(background, notices, battery);
}

/// Quem coleta e envia fora do Dart, para seguir com o app fechado. No Android
/// é o `TripService`; navegador e testes usam o próprio `TripTracker`.
abstract class TripEngine {
  Future<void> start({
    required String actorId,
    required String shipmentId,
    required Duration interval,
    required String baseUrl,
  });

  /// Para de coletar em [shipmentId] (nulo = qualquer uma). A fila fica.
  Future<void> stop(String? shipmentId);

  /// Manda o que ficou guardado; volta quando a tentativa acabou.
  Future<void> flush();

  /// Anota uma ocorrência da viagem, para subir quando der.
  Future<void> note(String shipmentId, String kind, {required String baseUrl});

  Future<EngineStatus> status();
  Future<TripHealth> health();
  Future<void> askBackground();
  Future<void> openNotices();
  Future<void> openApp();
}

/// Fala com o serviço nativo. A sessão não vai por aqui: o serviço lê a que o
/// aplicativo já gravou.
class NativeTripEngine implements TripEngine {
  const NativeTripEngine();

  static const _channel = MethodChannel('soberano/trip');

  Future<T?> _call<T>(String method, [Object? arguments]) async {
    try {
      return await _channel.invokeMethod<T>(method, arguments);
    } on PlatformException {
      return null;
    } on MissingPluginException {
      return null;
    }
  }

  @override
  Future<void> start({
    required String actorId,
    required String shipmentId,
    required Duration interval,
    required String baseUrl,
  }) => _call('start', {
    'actor': actorId,
    'shipment': shipmentId,
    'intervalMs': interval.inMilliseconds,
    'url': baseUrl,
  });

  @override
  Future<void> stop(String? shipmentId) =>
      _call('stop', {'shipment': shipmentId});

  @override
  Future<void> flush() => _call('flush');

  @override
  Future<void> note(
    String shipmentId,
    String kind, {
    required String baseUrl,
  }) => _call('note', {'shipment': shipmentId, 'kind': kind, 'url': baseUrl});

  @override
  Future<EngineStatus> status() async {
    final raw = await _call<Map<Object?, Object?>>('status') ?? const {};
    DateTime? time(Object? ms) =>
        ms is int ? DateTime.fromMillisecondsSinceEpoch(ms) : null;
    return EngineStatus(
      running: raw['running'] == true,
      shipmentId: raw['shipment'] as String?,
      waiting: raw['waiting'] as int? ?? 0,
      sentAt: time(raw['sentAt']),
      heardAt: time(raw['heardAt']),
      failing: raw['failing'] == true,
      ended: raw['ended'] as String?,
      endedTrip: raw['endedTrip'] as String?,
    );
  }

  @override
  Future<TripHealth> health() async {
    final raw = await _call<Map<Object?, Object?>>('health') ?? const {};
    return TripHealth(
      background: raw['background'] != false,
      notices: raw['notices'] != false,
      battery: raw['battery'] != false,
    );
  }

  @override
  Future<void> askBackground() => _call('askBackground');

  @override
  Future<void> openNotices() => _call('openNotices');

  @override
  Future<void> openApp() => _call('openApp');
}
