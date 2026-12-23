import 'dart:convert';

import 'package:http/http.dart' as http;

import '../domain/models.dart';

/// Cliente HTTP da API de leitura. Escrita nunca passa por aqui: todo fato do
/// domínio entra pela fila de eventos (Doc 9 §4.3).
class ApiClient {
  ApiClient({
    required this.baseUrl,
    this.tokenProvider,
    this.onUnauthorized,
    this.propertyIdProvider,
    this.onRefusal,
    http.Client? client,
  }) : _client = client ?? http.Client();

  final String baseUrl;
  final String? Function()? tokenProvider;
  final void Function()? onUnauthorized;
  final String Function()? propertyIdProvider;
  final void Function(http.Response)? onRefusal;
  final http.Client _client;

  Map<String, String> get _headers {
    final token = tokenProvider?.call();
    if (token == null || token.isEmpty) return const {};
    final farm = propertyIdProvider?.call();
    return {'authorization': 'Bearer $token', 'x-property-id': ?farm};
  }

  /// Leitura avulsa de um objeto: devolve o que vem em `data`. Rota que esta API
  /// ainda não tem sai como [ApiStatusException] 404.
  Future<Map<String, Object?>> readObject(String path) async {
    final res = await _client
        .get(Uri.parse('$baseUrl$path'), headers: _headers)
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) throw ApiStatusException(res.statusCode);
    final data = (jsonDecode(res.body) as Map)['data'];
    if (data is! Map) throw const FormatException('resposta sem objeto');
    return data.cast<String, Object?>();
  }

  /// Comunicados que a pessoa ainda não fechou, em nenhum aparelho.
  Future<List<Map<String, Object?>>> announcements() async {
    final res = await _client
        .get(Uri.parse('$baseUrl/v1/announcements'), headers: _headers)
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) throw ApiStatusException(res.statusCode);
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data.cast<Map<String, Object?>>();
  }

  /// Falso pede outra tentativa; comunicado que sumiu conta como fechado.
  Future<bool> dismissAnnouncement(String id) async {
    final res = await _client
        .post(
          Uri.parse('$baseUrl/v1/announcements/$id/dismiss'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    return res.statusCode == 200 || res.statusCode == 404;
  }

  /// Aceite do termo. Não é fato do rebanho: vai direto, fora da fila.
  /// Versão do termo que a pessoa já aceitou em qualquer aparelho.
  Future<String?> acceptedTerms() async {
    final res = await _client
        .get(Uri.parse('$baseUrl/v1/me/terms'), headers: _headers)
        .timeout(const Duration(seconds: 3));
    if (res.statusCode != 200) return null;
    final data = (jsonDecode(res.body) as Map)['data'];
    return data is Map ? data['version'] as String? : null;
  }

  Future<bool> acceptTerms(String version, DateTime at) async {
    final res = await _client
        .post(
          Uri.parse('$baseUrl/v1/me/terms'),
          headers: {..._headers, 'content-type': 'application/json'},
          body: jsonEncode({
            'version': version,
            'acceptedAt': at.toUtc().toIso8601String(),
          }),
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    return res.statusCode == 200 || res.statusCode == 201;
  }

  Future<List<Animal>> animals(String propertyId) async {
    final res = await _client
        .get(
          Uri.parse('$baseUrl/v1/animals?propertyId=$propertyId'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data.cast<Map<String, Object?>>().map(_animalFromJson).toList();
  }

  Future<List<TraceEvent>> timeline(String animalId) async {
    final res = await _client
        .get(
          Uri.parse('$baseUrl/v1/animals/$animalId/timeline'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data.cast<Map<String, Object?>>().map(_eventFromJson).toList();
  }

  Future<List<AnimalIdentifier>> identifiers(String animalId) async {
    final res = await _client
        .get(
          Uri.parse('$baseUrl/v1/animals/$animalId/identifiers'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data
        .cast<Map<String, Object?>>()
        .map(
          (j) => AnimalIdentifier(
            id: j['id'] as String,
            type: j['type'] as String,
            rfidCode: j['rfidCode'] as String?,
            visualTagNumber: j['visualTagNumber'] as String?,
            officialNumber: j['officialNumber'] as String?,
            active: j['active'] as bool? ?? false,
            linkedAt: DateTime.parse(j['linkedAt'] as String).toLocal(),
            unlinkedAt: j['unlinkedAt'] == null
                ? null
                : DateTime.parse(j['unlinkedAt'] as String).toLocal(),
            unlinkReason: j['unlinkReason'] as String?,
          ),
        )
        .toList();
  }

  Future<List<AnimalRelation>> relations(String animalId) async {
    final res = await _client
        .get(
          Uri.parse('$baseUrl/v1/animals/$animalId/relations'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data
        .cast<Map<String, Object?>>()
        .map(
          (j) => AnimalRelation(
            relation: j['relation'] as String,
            animalId: j['animalId'] as String,
            visualTagNumber: (j['visualTagNumber'] as String?) ?? '—',
            sex: (j['sex'] as String?) ?? '?',
            breed: (j['breedCode'] as String?) ?? '—',
          ),
        )
        .toList();
  }

  Future<List<VetProduct>> vetProducts() async {
    final res = await _client
        .get(Uri.parse('$baseUrl/v1/catalog/vet-products'), headers: _headers)
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data
        .cast<Map<String, Object?>>()
        .map(
          (j) => VetProduct(
            code: j['code'] as String,
            name: j['name'] as String,
            kind: j['kind'] as String?,
            activeIngredient: j['activeIngredient'] as String?,
            withdrawalSlaughterDays:
                (j['withdrawalSlaughterDays'] as num?)?.toInt() ?? 0,
            withdrawalMilkDays: (j['withdrawalMilkDays'] as num?)?.toInt() ?? 0,
            target: j['target'] as String?,
          ),
        )
        .toList();
  }

  Future<List<Paddock>> paddocks(String propertyId) async {
    final res = await _client
        .get(
          Uri.parse('$baseUrl/v1/properties/$propertyId/paddocks'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data
        .cast<Map<String, Object?>>()
        .map(
          (j) => Paddock(
            id: j['id'] as String,
            name: j['name'] as String,
            areaHa: _toDouble(j['areaHa']) ?? 0,
            animalCount: (j['animalCount'] as num?)?.toInt() ?? 0,
            alertCount: (j['alertCount'] as num?)?.toInt() ?? 0,
            boundary: parseGeoJsonRing(j['geometry']),
            version: (j['version'] as num?)?.toInt() ?? 1,
          ),
        )
        .toList();
  }

  Future<List<PaddockAnimal>> paddockAnimals(
    String propertyId,
    String paddockId,
  ) async {
    final res = await _client
        .get(
          Uri.parse(
            '$baseUrl/v1/properties/$propertyId/paddocks/$paddockId/animals',
          ),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data
        .cast<Map<String, Object?>>()
        .map(
          (j) => PaddockAnimal(
            animalId: j['animalId'] as String,
            sex: (j['sex'] as String?) ?? '?',
            breed: (j['breedCode'] as String?) ?? '—',
            visualTagNumber: (j['visualTagNumber'] as String?) ?? '—',
            lifecycleStatus: (j['lifecycleStatus'] as String?) ?? 'ACTIVE',
            withdrawalUntil: j['withdrawalUntil'] == null
                ? null
                : DateTime.parse(j['withdrawalUntil'] as String),
            lastWeightKg: _toDouble(j['lastWeightKg']) ?? 0,
          ),
        )
        .toList();
  }

  /// Avisos do campo em aberto na fazenda em foco (cabeçalho `x-property-id`).
  Future<List<FieldNotice>> notices() async {
    final res = await _client
        .get(Uri.parse('$baseUrl/v1/notices?status=open'), headers: _headers)
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data.cast<Map<String, Object?>>().map(FieldNotice.fromJson).toList();
  }

  /// Os avisos que esta pessoa mandou, com o que aconteceu depois.
  Future<List<MyNotice>> myNotices() async {
    final res = await _client
        .get(Uri.parse('$baseUrl/v1/notices/mine'), headers: _headers)
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data.cast<Map<String, Object?>>().map(MyNotice.fromJson).toList();
  }

  /// Quem responde pela fazenda em foco, com o telefone cadastrado.
  Future<List<Object?>> contacts() async {
    final res = await _client
        .get(Uri.parse('$baseUrl/v1/field/contacts'), headers: _headers)
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) throw ApiStatusException(res.statusCode);
    return (jsonDecode(res.body) as Map)['data'] as List;
  }

  /// Tarefas abertas de quem entrou, na fazenda em foco.
  Future<List<Object?>> myTasks() async {
    final res = await _client
        .get(Uri.parse('$baseUrl/v1/tasks/mine'), headers: _headers)
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) throw ApiStatusException(res.statusCode);
    return (jsonDecode(res.body) as Map)['data'] as List;
  }

  Future<List<Shipment>> shipments(String propertyId) async {
    final res = await _client
        .get(
          Uri.parse('$baseUrl/v1/shipments?propertyId=$propertyId'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final data = (jsonDecode(res.body) as Map)['data'] as List;
    return data
        .cast<Map<String, Object?>>()
        .map(
          (j) => Shipment(
            shipmentId: j['shipmentId'] as String,
            purpose: (j['purpose'] as String?) ?? 'OTHER',
            destinationPropertyId: j['destinationPropertyId'] as String?,
            status: (j['status'] as String?) ?? 'DRAFT',
            animalCount: (j['animalCount'] as num?)?.toInt() ?? 0,
            receivedCount: (j['receivedCount'] as num?)?.toInt() ?? 0,
            discrepancyCount: (j['discrepancyCount'] as num?)?.toInt() ?? 0,
            vehiclePlate: j['vehiclePlate'] as String?,
            gtaNumber: j['gtaNumber'] as String?,
          ),
        )
        .toList();
  }

  Future<ShipmentDetail> shipmentDetail(String shipmentId) async {
    final res = await _client
        .get(Uri.parse('$baseUrl/v1/shipments/$shipmentId'), headers: _headers)
        .timeout(const Duration(seconds: 10));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    final json = jsonDecode(res.body) as Map<String, Object?>;
    final animals = (json['animals'] as List? ?? const [])
        .cast<Map<String, Object?>>()
        .map(
          (j) => ShipmentAnimal(
            animalId: j['animalId'] as String,
            visualTagNumber: j['visualTagNumber'] as String?,
            rfidCode: j['rfidCode'] as String?,
            received: j['received'] as bool? ?? false,
            discrepancy: j['discrepancy'] as String?,
          ),
        )
        .toList();
    return ShipmentDetail(
      shipmentId: json['shipmentId'] as String,
      status: (json['status'] as String?) ?? 'DRAFT',
      gtaNumber: json['gtaNumber'] as String?,
      gtaUf: json['gtaUf'] as String?,
      animals: animals,
    );
  }

  Future<Map<String, Object?>> animalDossier(String animalId) async {
    final res = await _client
        .get(
          Uri.parse('$baseUrl/v1/reports/animals/$animalId.json'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 15));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    return (jsonDecode(res.body) as Map).cast<String, Object?>();
  }

  Future<List<int>> animalDossierPdf(String animalId) async {
    final res = await _client
        .get(
          Uri.parse('$baseUrl/v1/reports/animals/$animalId.pdf'),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 20));
    _checkUnauthorized(res);
    if (res.statusCode != 200) {
      throw http.ClientException('HTTP ${res.statusCode}');
    }
    return res.bodyBytes;
  }

  /// Um 401 de pedido feito com um token que já foi trocado (senha nova) não
  /// encerra a sessão atual.
  void noticeUnauthorized(http.Response response) {
    final sent = response.request?.headers['authorization'];
    final token = tokenProvider?.call();
    if (sent == null || token == null || sent == 'Bearer $token') {
      onUnauthorized?.call();
    }
  }

  void _checkUnauthorized(http.Response response) {
    if (response.statusCode == 403) onRefusal?.call(response);
    if (response.statusCode != 401) return;
    noticeUnauthorized(response);
    throw const SessionExpiredException();
  }

  void close() => _client.close();
}

/// O servidor respondeu, mas não com o que foi pedido: não é falta de internet.
class ApiStatusException implements Exception {
  const ApiStatusException(this.status);

  final int status;

  @override
  String toString() => 'HTTP $status';
}

class SessionExpiredException implements Exception {
  const SessionExpiredException();

  @override
  String toString() => 'Sua sessão terminou. Entre novamente para continuar.';
}

Animal _animalFromJson(Map<String, Object?> j) {
  final birth = j['birthDate'] as String?;
  final months = birth == null
      ? null
      : (DateTime.now().difference(DateTime.parse(birth)).inDays / 30.44)
            .floor();
  final withdrawal = j['withdrawalUntil'] as String?;
  return Animal(
    animalId: j['animalId'] as String,
    visualTagNumber: (j['visualTagNumber'] as String?) ?? '—',
    rfidCode: _formatRfid(j['rfidCode'] as String?),
    secondaryRfidCode: switch (j['secondaryRfidCode']) {
      final String code => _formatRfid(code),
      _ => null,
    },
    officialAnimalId: _formatOfficial(j['officialAnimalId'] as String?),
    sex: (j['sex'] as String?) ?? '?',
    breed: _breedLabel(j['breedCode'] as String?),
    ageMonths: months,
    lot: (j['herdLot'] as String?) ?? 'Sem lote',
    status: _statusFrom(
      j['lifecycleStatus'] as String?,
      quarantined: j['quarantined'] == true,
    ),
    lastWeightKg: _toDouble(j['lastWeightKg']) ?? 0,
    gmdKgDay: _toDouble(j['gmdKgDay']) ?? 0,
    withdrawalUntil: withdrawal == null ? null : DateTime.parse(withdrawal),
    paddockId: j['paddockId'] as String?,
    damId: j['damId'] as String?,
    birthDate: parseDateOnly(birth),
    brucellosisVaccinatedAt: switch (j['brucellosisVaccinatedAt']) {
      final String at => DateTime.tryParse(at),
      _ => null,
    },
    weanedAt: switch (j['weanedAt']) {
      final String at => DateTime.tryParse(at),
      _ => null,
    },
  );
}

TraceEvent _eventFromJson(Map<String, Object?> j) {
  final type = j['eventType'] as String;
  final payload = (j['payload'] as Map?)?.cast<String, Object?>() ?? const {};
  return TraceEvent(
    eventId: j['eventId'] as String,
    kind: EventKind.fromWire(type) ?? EventKind.corrected,
    occurredAt: DateTime.parse(j['occurredAt'] as String).toLocal(),
    syncState: _syncStateFrom(j['syncStatus'] as String?),
    actor: (j['actorName'] as String?) ?? 'desconhecido',
    detail: _detailFor(type, payload),
    flagged: (j['corrected'] as bool?) ?? false,
  );
}

String? _detailFor(String type, Map<String, Object?> payload) {
  switch (type) {
    case 'WEIGHING':
      final kg = _toDouble(payload['weightKg']);
      final source = payload['weightSource'] == 'SCALE'
          ? 'balança ${payload['scaleId'] ?? ''}'.trim()
          : 'digitado';
      return kg == null
          ? null
          : '${kg.toStringAsFixed(1).replaceAll('.', ',')} kg · $source';
    case 'VACCINATION':
    case 'TREATMENT':
      final product = payload['productRef'];
      final dose = payload['dosage'];
      return [product, dose].where((e) => e != null).join(' · ');
    case 'LINK_IDENTIFIER':
      return 'RFID ${payload['rfidCode'] ?? ''}'.trim();
    case 'FIELD_NOTICE':
      return payload['kind'] as String?;
    case 'HEAT_OBSERVED':
      return payload['sign'] as String?;
    case 'LOT_CHANGE':
      return '${payload['fromLot'] ?? '—'} → ${payload['toLot'] ?? '—'}';
    default:
      return null;
  }
}

SyncState _syncStateFrom(String? s) => switch (s) {
  'CONFIRMED_ON_BLOCKCHAIN' => SyncState.confirmedOnBlockchain,
  'PENDING_BLOCKCHAIN' => SyncState.pendingBlockchain,
  'ACCEPTED_BY_API' => SyncState.acceptedByApi,
  _ => SyncState.acceptedByApi,
};

/// Quarentena só vale para quem está na fazenda: morto ou em viagem continua
/// morto ou em viagem. Carência é outra coisa e fica em `withdrawalUntil`.
LifecycleStatus _statusFrom(String? s, {required bool quarantined}) {
  return switch (s) {
    'IN_TRANSIT' => LifecycleStatus.inTransit,
    'QUARANTINED' => LifecycleStatus.quarantined,
    'SLAUGHTERED' => LifecycleStatus.slaughtered,
    'DEAD' => LifecycleStatus.dead,
    'CLOSED' => LifecycleStatus.closed,
    _ => quarantined ? LifecycleStatus.quarantined : LifecycleStatus.active,
  };
}

double? _toDouble(Object? v) => switch (v) {
  null => null,
  num n => n.toDouble(),
  String s => double.tryParse(s),
  _ => null,
};

/// RFID e número oficial são exibidos agrupados para leitura em campo, mas
/// armazenados sem separador — são identificadores distintos e nunca se
/// misturam (Regra Fundamental de Identificação).
String _formatRfid(String? raw) {
  if (raw == null || raw.length < 4) return raw ?? '—';
  return '${raw.substring(0, 3)} ${raw.substring(3)}';
}

String? _formatOfficial(String? raw) => raw == null ? null : _formatRfid(raw);

String _breedLabel(String? code) => switch (code) {
  'NELORE' => 'Nelore',
  'ABERDEEN' => 'Aberdeen',
  'ANGUS' => 'Angus',
  null => '—',
  _ => code[0] + code.substring(1).toLowerCase(),
};

/// Extrai o anel externo de um Polygon GeoJSON como pares
/// `[longitude, latitude]`.
///
/// O GeoJSON fecha o polígono repetindo o primeiro ponto no fim; o app trabalha
/// com o anel aberto, então a repetição é descartada — mantê-la faria o mapa
/// desenhar um vértice fantasma em cima do primeiro.
List<List<double>> parseGeoJsonRing(Object? geometry) {
  if (geometry is! Map) return const [];
  final coordinates = geometry['coordinates'];
  if (coordinates is! List || coordinates.isEmpty) return const [];

  final outerRing = coordinates.first;
  if (outerRing is! List) return const [];

  final points = <List<double>>[];
  for (final pair in outerRing) {
    if (pair is! List || pair.length < 2) continue;
    final lon = (pair[0] as num).toDouble();
    final lat = (pair[1] as num).toDouble();
    points.add([lon, lat]);
  }

  if (points.length > 1 &&
      points.first[0] == points.last[0] &&
      points.first[1] == points.last[1]) {
    points.removeLast();
  }

  return points;
}
