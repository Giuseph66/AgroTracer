import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/services.dart';
import '../../domain/models.dart';

/// Embarque como a tela precisa. `Shipment` (domain) não traz origem, destino
/// nem a hora de saída, que `GET /v1/shipments` já devolve.
class Trip {
  const Trip({
    required this.id,
    required this.status,
    required this.animalCount,
    this.missingCount = 0,
    this.originName,
    this.originPropertyId,
    this.purpose,
    this.destinationName,
    this.destinationPropertyId,
    this.dispatchedAt,
    this.receivedAt,
    this.vehiclePlate,
    this.gtaNumber,
    this.animals,
  });

  /// Uma linha de `GET /v1/shipments` ou das viagens de `GET /v1/driver/me`.
  factory Trip.fromJson(
    Map<String, Object?> json, {
    List<ShipmentAnimal>? animals,
  }) {
    final count = (json['animalCount'] as num?)?.toInt() ?? 0;
    return Trip(
      id: json['shipmentId'] as String,
      status: (json['status'] as String?) ?? 'DRAFT',
      animalCount: count,
      missingCount: count - ((json['receivedCount'] as num?)?.toInt() ?? 0),
      originName: json['originName'] as String?,
      originPropertyId: json['originPropertyId'] as String?,
      purpose: json['purpose'] as String?,
      destinationName: json['destinationName'] as String?,
      destinationPropertyId: json['destinationPropertyId'] as String?,
      dispatchedAt: DateTime.tryParse('${json['dispatchedAt']}'),
      receivedAt: DateTime.tryParse('${json['receivedAt']}'),
      vehiclePlate: json['vehiclePlate'] as String?,
      gtaNumber: json['gtaNumber'] as String?,
      animals: animals,
    );
  }

  final String id;
  final String status;
  final int animalCount;
  final int missingCount;
  final String? originName;
  final String? originPropertyId;

  /// Para que o gado vai (ABATE, VENDA...); carência só barra no abate.
  final String? purpose;
  final String? destinationName;
  final String? destinationPropertyId;
  final DateTime? dispatchedAt;
  final DateTime? receivedAt;
  final String? vehiclePlate;
  final String? gtaNumber;

  /// Em preparo: a lista ainda muda no site e o gado não saiu.
  bool get isDraft => status == 'DRAFT';

  /// Embarque descartado antes de sair: nunca foi viagem.
  bool get isDiscarded => status == 'CANCELLED' && dispatchedAt == null;

  /// Quem saiu no caminhão. Sem essa lista não há o que gravar na chegada.
  final List<ShipmentAnimal>? animals;
}

enum TripProblem { offline, server }

class TripList {
  const TripList(this.trips, {this.problem, this.known = true});

  final List<Trip> trips;
  final TripProblem? problem;

  /// Falso quando nunca se conseguiu baixar a lista: vazio não é "não tem".
  final bool known;
}

/// Lê os embarques e guarda no aparelho, junto com quem vem em cada caminhão
/// que chega ou sai daqui: o curral onde o gado sobe e desce não tem internet.
class TripReader {
  TripReader(this.services, {http.Client? client})
    : _client = client ?? services.client ?? http.Client(),
      _ownsClient = client == null && services.client == null;

  final AppServices services;
  final http.Client _client;
  final bool _ownsClient;

  String get _propertyId => services.herd.propertyId;

  /// Motorista vê as viagens dele, de qualquer fazenda: a lista é da pessoa e
  /// não pode se misturar com a da fazenda num aparelho compartilhado.
  bool get _driving => services.auth.onlyDrives;

  String get _key => _driving
      ? 'traceagro.shipments.v1.driver.${services.auth.identity.actorId}'
      : 'traceagro.shipments.v1.$_propertyId';

  void close() {
    if (_ownsClient) _client.close();
  }

  Future<TripList> cached() async {
    final saved = await _read();
    if (saved != null) {
      return TripList(_parse(saved.list, saved.animals));
    }
    if (_driving) return const TripList([], known: false);
    // O cache do rebanho não sabe origem nem destino: só mostra.
    final old = [
      for (final s in services.herd.shipments)
        // Sem a hora de saída não dá para saber se foi viagem ou descarte.
        if (s.status != 'CANCELLED')
          Trip(id: s.shipmentId, status: s.status, animalCount: s.animalCount),
    ];
    return TripList(old, known: old.isNotEmpty);
  }

  Future<TripList> fetch() async {
    // Fixos até o fim: a fazenda pode trocar com o pedido no caminho.
    final farm = _propertyId;
    final key = _key;
    final driving = _driving;
    try {
      final list =
          ((await _get('/v1/shipments?propertyId=$farm'))['data'] as List)
              .cast<Map<String, Object?>>();
      final animals = <String, Object?>{...?(await _read())?.animals};
      for (final s in list) {
        // Motorista não recebe gado: não baixa quem vem no caminhão.
        final leaving = s['originPropertyId'] == farm;
        final wanted =
            s['status'] == 'DISPATCHED' &&
                (leaving || s['destinationPropertyId'] == farm) ||
            s['status'] == 'DRAFT' && leaving;
        if (driving || !wanted) {
          continue;
        }
        final id = s['shipmentId'] as String;
        try {
          final detail = await _get('/v1/shipments/$id');
          final inner = detail['data'];
          animals[id] = (inner is Map ? inner : detail)['animals'];
        } catch (_) {
          // Fica a lista baixada antes, se houver.
        }
      }
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        key,
        jsonEncode({'list': list, 'animals': animals}),
      );
      return TripList(_parse(list, animals));
    } catch (err) {
      final old = await cached();
      return TripList(
        old.trips,
        known: old.known,
        problem: err is http.ClientException || err is TimeoutException
            ? TripProblem.offline
            : TripProblem.server,
      );
    }
  }

  Future<Map<String, Object?>> _get(String path) async {
    final res = await _client
        .get(
          Uri.parse('${services.api.baseUrl}$path'),
          headers: services.auth.headers,
        )
        .timeout(const Duration(seconds: 10));
    services.auth.noticeRefusal(res);
    if (res.statusCode == 401) services.api.noticeUnauthorized(res);
    if (res.statusCode != 200) throw StateError('HTTP ${res.statusCode}');
    return (jsonDecode(res.body) as Map).cast<String, Object?>();
  }

  Future<({List<Map<String, Object?>> list, Map<String, Object?> animals})?>
  _read() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_key);
      if (raw == null) return null;
      final saved = jsonDecode(raw) as Map;
      return (
        list: (saved['list'] as List).cast<Map<String, Object?>>(),
        animals: (saved['animals'] as Map).cast<String, Object?>(),
      );
    } catch (_) {
      return null;
    }
  }

  List<Trip> _parse(
    List<Map<String, Object?>> list,
    Map<String, Object?> animals,
  ) => [
    for (final s in list)
      if (Trip.fromJson(s, animals: _animals(animals[s['shipmentId']]))
          case final trip when !trip.isDiscarded)
        trip,
  ];

  /// Cada animal conta uma vez, mesmo que a resposta o repita (um por chip).
  List<ShipmentAnimal>? _animals(Object? raw) {
    if (raw is! List) return null;
    final byId = <String, ShipmentAnimal>{};
    for (final a in raw.cast<Map<String, Object?>>()) {
      final id = a['animalId'] as String;
      byId.putIfAbsent(
        id,
        () => ShipmentAnimal(
          animalId: id,
          visualTagNumber: a['visualTagNumber'] as String?,
          rfidCode: a['rfidCode'] as String?,
          secondaryRfidCode: a['secondaryRfidCode'] as String?,
          received: a['received'] as bool? ?? false,
        ),
      );
    }
    return byId.values.toList();
  }
}
