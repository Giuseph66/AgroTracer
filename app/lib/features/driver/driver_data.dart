import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/services.dart';
import '../../data/api_client.dart';
import '../shipment/shipment_data.dart';

/// O que `GET /v1/driver/me` conta para quem dirige: os dados que a pessoa
/// passou para a fazenda, as viagens dela e a regra do rastreio.
@immutable
class DriverInfo {
  const DriverInfo({
    required this.trips,
    required this.trackingEnabled,
    required this.intervalSeconds,
    this.name,
    this.phone,
    this.licenseCategory,
    this.licenseValidUntil,
    this.carrierName,
    this.organizationName,
    this.tripCount,
  });

  factory DriverInfo.fromJson(Map<String, Object?> json) {
    final driver = switch (json['driver']) {
      final Map m => m,
      _ => const {},
    };
    final tracking = switch (json['tracking']) {
      final Map m => m,
      _ => const {},
    };
    String? text(Object? value) {
      final words = value is String ? value.trim() : '';
      return words.isEmpty ? null : words;
    }

    return DriverInfo(
      name: text(driver['name']),
      phone: text(driver['phone']),
      licenseCategory: text(driver['licenseCategory']),
      licenseValidUntil: DateTime.tryParse('${driver['licenseValidUntil']}'),
      carrierName: text(driver['carrierName']),
      organizationName: text(json['organizationName']),
      trackingEnabled: tracking['enabled'] == true,
      intervalSeconds: (tracking['intervalSeconds'] as num?)?.toInt() ?? 30,
      trips: [
        for (final trip in json['trips'] as List)
          if (Trip.fromJson((trip as Map).cast<String, Object?>())
              case final trip when !trip.isDiscarded)
            trip,
      ],
      tripCount: switch (json['stats']) {
        {'trips': final num n} => n.toInt(),
        _ => null,
      },
    );
  }

  final String? name;
  final String? phone;
  final String? licenseCategory;

  /// Último dia em que a CNH vale.
  final DateTime? licenseValidUntil;
  final String? carrierName;
  final String? organizationName;
  final bool trackingEnabled;
  final int intervalSeconds;

  /// As últimas viagens; [tripCount] conta todas.
  final List<Trip> trips;
  final int? tripCount;
}

enum DriverProblem {
  offline,
  server,

  /// API que ainda não tem esta rota: não há dados nem rastreio.
  missing,
}

/// Os dados do motorista, com a última cópia guardada por pessoa: na estrada
/// o sinal some e ele precisa mostrar a guia mesmo assim.
class DriverBook extends ChangeNotifier {
  DriverBook(this._services)
    : _key = 'traceagro.driver.v1.${_services.auth.identity.actorId}';

  /// Muda pouco: a viagem aberta vem da outra lista, a cada 30 segundos.
  static const _freshFor = Duration(minutes: 10);

  final AppServices _services;
  final String _key;

  DriverInfo? _info;
  DriverInfo? get info => _info;

  DriverProblem? _problem;
  DriverProblem? get problem => _problem;

  bool _loading = false;
  bool get loading => _loading;

  DateTime? _loadedAt;
  bool _restored = false;
  bool _disposed = false;

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  void _tell() {
    if (!_disposed) notifyListeners();
  }

  Future<void> restore() async {
    if (_restored) return;
    _restored = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_key);
      if (raw == null || _info != null) return;
      _info = DriverInfo.fromJson(
        (jsonDecode(raw) as Map).cast<String, Object?>(),
      );
      _tell();
    } catch (_) {
      // Cópia com defeito: espera a do servidor.
    }
  }

  Future<void> loadIfOld() async {
    final at = _loadedAt;
    if (at != null && DateTime.now().difference(at) < _freshFor) return;
    await load();
  }

  Future<void> load() async {
    if (_loading || _disposed) return;
    _loading = true;
    _tell();
    try {
      final json = await _services.api.readObject('/v1/driver/me');
      _info = DriverInfo.fromJson(json);
      _problem = null;
      _loadedAt = DateTime.now();
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_key, jsonEncode(json));
    } on ApiStatusException catch (err) {
      _problem = err.status == 404
          ? DriverProblem.missing
          : DriverProblem.server;
      if (err.status == 404) _loadedAt = DateTime.now();
    } on http.ClientException {
      _problem = DriverProblem.offline;
    } on TimeoutException {
      _problem = DriverProblem.offline;
    } catch (_) {
      _problem = DriverProblem.server;
    } finally {
      _loading = false;
      _tell();
    }
  }
}
