import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';

import '../theme/tokens.dart';

/// Onde o caminhão estava e quando. Não é evento: não entra na fila de
/// registros nem gasta a sequência do aparelho (R27).
@immutable
class TripPoint {
  const TripPoint({
    required this.lat,
    required this.lon,
    required this.recordedAt,
    this.accuracyM,
    this.speedKmh,
    this.heading,
  });

  final double lat;
  final double lon;

  /// Hora do GPS, em UTC. É por ela que o servidor reconhece repetição.
  final DateTime recordedAt;
  final double? accuracyM;
  final double? speedKmh;
  final double? heading;

  Map<String, Object?> toJson() => {
    'lat': lat,
    'lon': lon,
    'recordedAt': recordedAt.toIso8601String(),
    'accuracyM': ?accuracyM,
    'speedKmh': ?speedKmh,
    'heading': ?heading,
  };

  /// Forma curta de guardar: a fila chega a milhares de pontos.
  List<num?> pack() => [
    recordedAt.millisecondsSinceEpoch,
    lat,
    lon,
    accuracyM,
    speedKmh,
    heading,
  ];

  factory TripPoint.unpack(List<dynamic> raw) => TripPoint(
    recordedAt: DateTime.fromMillisecondsSinceEpoch(
      (raw[0] as num).toInt(),
      isUtc: true,
    ),
    lat: (raw[1] as num).toDouble(),
    lon: (raw[2] as num).toDouble(),
    accuracyM: (raw[3] as num?)?.toDouble(),
    speedKmh: (raw[4] as num?)?.toDouble(),
    heading: (raw[5] as num?)?.toDouble(),
  );
}

/// Por que o celular não está dando a posição. Cada um pede uma coisa
/// diferente da pessoa.
enum TrackingBlock {
  gpsOff,
  denied,

  /// O sistema não pergunta mais: só pelos ajustes do celular.
  deniedForever,
  unsupported,
}

/// O GPS do aparelho; em teste entra um falso.
abstract class PositionSource {
  /// Nulo = pode ligar. Com [ask], pede a permissão ao sistema.
  Future<TrackingBlock?> ready({required bool ask});

  /// Posições de tempos em tempos, também com a tela apagada.
  Stream<TripPoint> watch(Duration interval);

  /// Abre a tela do celular onde [block] se resolve.
  Future<void> openSettings(TrackingBlock block);
}

class DevicePositionSource implements PositionSource {
  const DevicePositionSource();

  /// O geolocator não pede a permissão do aviso fixo (Android 13+).
  static const _notices = MethodChannel('soberano/notices');

  @override
  Future<TrackingBlock?> ready({required bool ask}) async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        return TrackingBlock.gpsOff;
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied && ask) {
        permission = await Geolocator.requestPermission();
      }
      final block = switch (permission) {
        LocationPermission.denied => TrackingBlock.denied,
        LocationPermission.deniedForever => TrackingBlock.deniedForever,
        LocationPermission.whileInUse || LocationPermission.always => null,
        LocationPermission.unableToDetermine => TrackingBlock.unsupported,
      };
      if (block == null && ask) await _askForNotice();
      return block;
    } catch (_) {
      return TrackingBlock.unsupported;
    }
  }

  /// Sem a permissão o rastreio funciona igual, só que sem o aviso na barra:
  /// recusar não impede nada.
  Future<void> _askForNotice() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    try {
      await _notices.invokeMethod<bool>('ask');
    } catch (_) {
      // Aparelho sem o canal: segue sem o aviso.
    }
  }

  @override
  Stream<TripPoint> watch(Duration interval) => Geolocator.getPositionStream(
    locationSettings: _settings(interval),
  ).map(_point);

  /// O filtro de distância fica no [TripTracker]: no sistema, caminhão parado
  /// não daria sinal nenhum e a viagem pareceria sem rastreio.
  static LocationSettings _settings(Duration interval) {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) {
      return const LocationSettings(accuracy: LocationAccuracy.high);
    }
    return AndroidSettings(
      accuracy: LocationAccuracy.high,
      intervalDuration: interval,
      // Pelo serviço de local do Android, e não pela biblioteca do Google Play:
      // por ela o pedido morreu sem erro no teste, e há celular que não a tem.
      forceLocationManager: true,
      foregroundNotificationConfig: ForegroundNotificationConfig(
        notificationTitle: 'Soberano: mandando a posição da viagem',
        notificationText: 'Para desligar, toque aqui.',
        notificationChannelName: 'Rastreio da viagem',
        notificationIcon: const AndroidResource(name: 'ic_trip'),
        color: TaPalette.standard.pasture,
        setOngoing: true,
        // Tela apagada: sem isto o ponto é lido, mas não sai do aparelho.
        enableWakeLock: true,
      ),
    );
  }

  static TripPoint _point(Position p) {
    double? positive(double value) =>
        value.isFinite && value >= 0 ? value : null;
    double round(double value, int places) =>
        double.parse(value.toStringAsFixed(places));
    final speed = positive(p.speed * 3.6);
    final heading = positive(p.heading);
    final accuracy = positive(p.accuracy);
    return TripPoint(
      lat: round(p.latitude, 6),
      lon: round(p.longitude, 6),
      recordedAt: p.timestamp.toUtc(),
      accuracyM: accuracy == null ? null : round(accuracy, 1),
      speedKmh: speed == null ? null : round(speed, 1),
      // Parado, o rumo é ruído.
      heading: heading == null || (speed ?? 0) < 3 ? null : round(heading, 0),
    );
  }

  @override
  Future<void> openSettings(TrackingBlock block) async {
    try {
      if (block == TrackingBlock.gpsOff) {
        await Geolocator.openLocationSettings();
      } else {
        await Geolocator.openAppSettings();
      }
    } catch (_) {
      // Navegador não abre os ajustes: a frase na tela já diz o que fazer.
    }
  }
}
