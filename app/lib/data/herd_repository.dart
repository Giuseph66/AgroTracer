import 'package:flutter/foundation.dart';
import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../core/sync/event_envelope.dart';
import '../domain/models.dart';
import 'api_client.dart';

/// Resultado de uma consulta de histórico. Distingue "não há eventos" de
/// "não deu para saber" — na rastreabilidade, essas duas coisas não podem
/// aparecer iguais para quem lê a ficha.
class TimelineResult {
  const TimelineResult({required this.events, this.unreachable = false});

  final List<TraceEvent> events;
  final bool unreachable;
}

/// Fonte de dados do rebanho para as telas.
///
/// Offline-first de verdade significa que a tela nunca fica em branco por falta
/// de rede: o cache local responde primeiro e o pull da API atualiza depois.
/// Enquanto o banco local (Drift) não entra, o "cache" é a base de demonstração
/// — o contrato visto pelas telas já é o definitivo.
class HerdRepository extends ChangeNotifier {
  HerdRepository({
    required this.api,
    this.propertyIdProvider,
    this.actorIdProvider,
    this.enabled,
  });

  String get _storageKey => 'traceagro.herd-cache.v2.$propertyId';

  final ApiClient api;
  final String Function()? propertyIdProvider;
  final String Function()? actorIdProvider;

  /// Os avisos que a pessoa mandou são dela: a chave leva quem é, para outra
  /// pessoa no mesmo aparelho não ler a conversa.
  String get _mineKey =>
      'traceagro.my-notices.v1.${actorIdProvider?.call() ?? ''}.$propertyId';

  /// Falso para quem só dirige: o rebanho é recusado para ele e o que está
  /// guardado no aparelho é de outra pessoa; não se lê, não se apaga.
  final bool Function()? enabled;

  bool get _enabled => enabled?.call() ?? true;

  /// Muda a cada troca de sessão ou de fazenda: resposta que chega depois é da
  /// fazenda anterior e não pode entrar no cache desta.
  int _generation = 0;

  String get propertyId => propertyIdProvider?.call() ?? DevIdentity.propertyId;

  /// Começa vazio de propósito. O rebanho que aparece na tela é o que veio do
  /// servidor (ou, na Fase 2, o que está no banco local do aparelho) — nunca
  /// um conjunto de exemplo, que daria ao operador a impressão de ter dados
  /// que ele não tem.
  List<Animal> _animals = const [];
  List<Animal> get animals => _animals;

  List<VetProduct> _vetProducts = const [];
  List<VetProduct> get vetProducts => _vetProducts;

  List<Paddock> _paddocks = const [];
  List<Paddock> get paddocks => _paddocks;

  List<Shipment> _shipments = const [];
  List<Shipment> get shipments => _shipments;

  /// Nulo = nunca se conseguiu baixar: não é o mesmo que "não tem aviso".
  List<FieldNotice>? _notices;
  List<FieldNotice>? get notices => _notices;

  /// A última tentativa falhou: o que aparece é o que já estava guardado.
  bool _noticesStale = false;
  bool get noticesStale => _noticesStale;

  bool _noticesLoading = false;
  bool get noticesLoading => _noticesLoading;

  List<MyNotice> _myNotices = const [];
  List<MyNotice> get myNotices => _myNotices;

  bool _loadedFromServer = false;
  bool get loadedFromServer => _loadedFromServer;

  bool _loading = false;
  bool get loading => _loading;

  String? _lastError;
  String? get lastError => _lastError;

  void resetSession() {
    _generation++;
    _animals = const [];
    _vetProducts = const [];
    _paddocks = const [];
    _shipments = const [];
    _notices = null;
    _myNotices = const [];
    _noticesStale = false;
    _noticesLoading = false;
    _loadedFromServer = false;
    _loading = false;
    _lastError = null;
    notifyListeners();
  }

  Future<void> restoreCache() async {
    if (!_enabled) return;
    final generation = _generation;
    // Separado do resto: a minha lista estragada não apaga o rebanho guardado.
    try {
      final prefs = await SharedPreferences.getInstance();
      if (generation != _generation) return;
      final mine = prefs.getString(_mineKey);
      if (mine != null) {
        _myNotices = (jsonDecode(mine) as List)
            .whereType<Map>()
            .map((j) => MyNotice.fromJson(j.cast<String, Object?>()))
            .toList();
        notifyListeners();
      }
    } catch (_) {
      // Volta do servidor na próxima leitura.
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      if (generation != _generation) return;
      final raw = prefs.getString(_storageKey);
      if (raw == null || raw.isEmpty) return;
      final cache = jsonDecode(raw) as Map;
      _animals = ((cache['animals'] as List?) ?? const [])
          .whereType<Map>()
          .map((j) => _animalFromCache(j.cast<String, Object?>()))
          .toList();
      _vetProducts = ((cache['vetProducts'] as List?) ?? const [])
          .whereType<Map>()
          .map((j) => _productFromCache(j.cast<String, Object?>()))
          .toList();
      _paddocks = ((cache['paddocks'] as List?) ?? const [])
          .whereType<Map>()
          .map((j) => _paddockFromCache(j.cast<String, Object?>()))
          .toList();
      _shipments = ((cache['shipments'] as List?) ?? const [])
          .whereType<Map>()
          .map((j) => _shipmentFromCache(j.cast<String, Object?>()))
          .toList();
      _notices = (cache['notices'] as List?)
          ?.whereType<Map>()
          .map((j) => FieldNotice.fromJson(j.cast<String, Object?>()))
          .toList();
      if (_animals.isNotEmpty) _loadedFromServer = false;
      notifyListeners();
    } catch (_) {
      // Cache corrompido não impede uma nova leitura do servidor.
    }
  }

  Future<void> refresh() async {
    if (!_enabled) return;
    final generation = _generation;
    final farm = propertyId;
    bool stale() => generation != _generation;
    _loading = true;
    notifyListeners();
    try {
      final animals = await api.animals(farm);
      if (stale()) return;
      _animals = animals;
      // Catálogo e áreas são dados de apoio; uma falha neles não deve esconder
      // o rebanho já baixado.
      try {
        final products = await api.vetProducts();
        if (stale()) return;
        _vetProducts = products;
        final paddocks = await api.paddocks(farm);
        if (stale()) return;
        _paddocks = paddocks;
        final shipments = await api.shipments(farm);
        if (stale()) return;
        _shipments = shipments;
      } catch (_) {
        // Mantém o último cache conhecido.
      }
      if (stale()) return;
      _loadedFromServer = true;
      _lastError = null;
      await _persistCache();
      await refreshNotices();
    } catch (err) {
      // Sem rede, o que já está carregado continua valendo — isso não é um
      // estado de erro para o operador, é o modo normal de trabalho no curral.
      if (!stale()) {
        _lastError = err.toString();
        _noticesStale = true;
      }
    } finally {
      if (!stale()) {
        _loading = false;
        notifyListeners();
      }
    }
  }

  Future<void> refreshCatalog() async {
    if (!_enabled) return;
    final generation = _generation;
    final products = await api.vetProducts();
    if (generation != _generation) return;
    _vetProducts = products;
    await _persistCache();
    notifyListeners();
  }

  Future<void> refreshAreas() async {
    if (!_enabled) return;
    final generation = _generation;
    final paddocks = await api.paddocks(propertyId);
    if (generation != _generation) return;
    _paddocks = paddocks;
    await _persistCache();
    notifyListeners();
  }

  /// Nunca falha: sem rede fica o que estava guardado, marcado como antigo.
  Future<void> refreshNotices() async {
    if (!_enabled || _noticesLoading) return;
    final generation = _generation;
    _noticesLoading = true;
    notifyListeners();
    try {
      final notices = await api.notices();
      if (generation != _generation) return;
      _notices = notices;
      _noticesStale = false;
      await _persistCache();
    } catch (_) {
      if (generation == _generation) {
        _noticesStale = true;
        _noticesLoading = false;
        notifyListeners();
      }
      return;
    }
    // A lista de abertos já está na tela; a minha vem depois, sem segurar.
    _noticesLoading = false;
    notifyListeners();
    try {
      final key = _mineKey;
      final mine = await api.myNotices();
      if (generation != _generation) return;
      _myNotices = mine;
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        key,
        jsonEncode(mine.map((n) => n.toJson()).toList()),
      );
      if (generation == _generation) notifyListeners();
    } catch (_) {
      // Fica o que estava guardado, e a tela não pode dizer "tudo certo".
      if (generation == _generation) {
        _noticesStale = true;
        notifyListeners();
      }
    }
  }

  Future<void> refreshShipments() async {
    if (!_enabled) return;
    final generation = _generation;
    final shipments = await api.shipments(propertyId);
    if (generation != _generation) return;
    _shipments = shipments;
    await _persistCache();
    notifyListeners();
  }

  /// Histórico do animal.
  ///
  /// Nunca completa com dados de exemplo quando o servidor não responde: uma
  /// ficha de rastreabilidade que exibe evento inventado é pior do que uma
  /// ficha vazia. Sem rede, a tela diz que não conseguiu carregar; quando o
  /// banco local entrar (Fase 2), o cache do próprio aparelho é que responde.
  Future<TimelineResult> timeline(String animalId) async {
    try {
      return TimelineResult(events: await api.timeline(animalId));
    } catch (err) {
      return TimelineResult(events: const [], unreachable: true);
    }
  }

  Animal? byRfid(String rfid) {
    for (final a in _animals) {
      if (a.hasChip(rfid)) return a;
    }
    return null;
  }

  /// Todos os animais com exatamente este número de brinco. É lista porque o
  /// número visual não é único (Doc 4): brinco reaproveitado existe.
  List<Animal> byTag(String number) =>
      _animals.where((a) => a.visualTagNumber == number.trim()).toList();

  /// Animais cujo brinco contém o que foi digitado; o número exato vem antes.
  List<Animal> matchingTag(String typed) {
    final term = typed.trim();
    int rank(Animal a) => a.visualTagNumber == term
        ? 0
        : a.visualTagNumber.startsWith(term)
        ? 1
        : 2;
    return _animals.where((a) => a.visualTagNumber.contains(term)).toList()
      ..sort((a, b) {
        final byRank = rank(a).compareTo(rank(b));
        return byRank != 0
            ? byRank
            : a.visualTagNumber.compareTo(b.visualTagNumber);
      });
  }

  Animal? byId(String animalId) {
    for (final a in _animals) {
      if (a.animalId == animalId) return a;
    }
    return null;
  }

  /// Aplica localmente o efeito de uma pesagem recém-registrada, para que a
  /// tela reflita o fato imediatamente — o servidor recalcula o oficial (R9).
  void applyLocalWeighing(String animalId, double weightKg) =>
      _updateLocal(animalId, (a) => a.copyWith(lastWeightKg: weightKg));

  /// Efeito local dos demais fatos do campo, até o servidor recalcular. Sem
  /// isso, quem está sem internet moveria o mesmo gado duas vezes ou pesaria
  /// um animal que acabou de registrar como morto.
  void applyLocalPaddock(String animalId, String paddockId) =>
      _updateLocal(animalId, (a) => a.copyWith(paddockId: paddockId));

  void applyLocalDeath(String animalId) =>
      _updateLocal(animalId, (a) => a.copyWith(status: LifecycleStatus.dead));

  void applyLocalIdentifier(
    String animalId, {
    String? visualTagNumber,
    String? rfidCode,
    String? officialAnimalId,
  }) => _updateLocal(
    animalId,
    (a) => a.copyWith(
      visualTagNumber: visualTagNumber,
      rfidCode: rfidCode,
      officialAnimalId: officialAnimalId,
    ),
  );

  void applyLocalWithdrawal(String animalId, DateTime until) => _updateLocal(
    animalId,
    (a) => a.withdrawalUntil != null && a.withdrawalUntil!.isAfter(until)
        ? a
        : a.copyWith(withdrawalUntil: until),
  );

  void _updateLocal(String animalId, Animal Function(Animal animal) change) {
    final index = _animals.indexWhere((a) => a.animalId == animalId);
    if (index < 0) return;
    _animals = [..._animals];
    _animals[index] = change(_animals[index]);
    _persistCache();
    notifyListeners();
  }

  /// Aplica localmente um animal recém-cadastrado, ainda pendente na fila —
  /// sem isso, o rebanho offline não sabe que ele existe até o evento
  /// sincronizar: nem a leitura por RFID nem a lista o encontram enquanto o
  /// aparelho estiver sem rede, e o operador acaba cadastrando o mesmo
  /// brinco de novo a cada leitura (visto com hardware real: 3 cadastros
  /// duplicados do mesmo RFID na fila, porque cada bip continuava "desconhecido").
  void applyLocalRegistration({
    required String animalId,
    required String visualTagNumber,
    String? rfidCode,
    String? officialAnimalId,
    required String sex,
    String breed = '',
    DateTime? birthDate,
    String? lot,
    String? damId,
  }) {
    if (_animals.any((a) => a.animalId == animalId)) return;
    final ageMonths = birthDate == null
        ? null
        : DateTime.now().difference(birthDate).inDays ~/ 30;
    _animals = [
      ..._animals,
      Animal(
        animalId: animalId,
        visualTagNumber: visualTagNumber,
        rfidCode: rfidCode ?? '',
        officialAnimalId: officialAnimalId,
        sex: sex,
        breed: breed,
        ageMonths: ageMonths != null && ageMonths < 0 ? 0 : ageMonths,
        lot: lot ?? '',
        status: LifecycleStatus.active,
        lastWeightKg: 0,
        gmdKgDay: 0,
        damId: damId,
        birthDate: birthDate == null
            ? null
            : DateTime(birthDate.year, birthDate.month, birthDate.day),
      ),
    ];
    _persistCache();
    notifyListeners();
  }

  Future<void> _persistCache() async {
    if (!_enabled) return;
    try {
      // Chave e conteúdo saem juntos, antes de esperar: a fazenda pode trocar.
      final key = _storageKey;
      final content = jsonEncode({
        'animals': _animals.map(_animalToCache).toList(),
        'vetProducts': _vetProducts.map(_productToCache).toList(),
        'paddocks': _paddocks.map(_paddockToCache).toList(),
        'shipments': _shipments.map(_shipmentToCache).toList(),
        'notices': _notices?.map((n) => n.toJson()).toList(),
      });
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(key, content);
    } catch (_) {
      // O cache é uma otimização; a sessão em memória continua funcionando.
    }
  }
}

Map<String, Object?> _animalToCache(Animal a) => {
  'animalId': a.animalId,
  'visualTagNumber': a.visualTagNumber,
  'rfidCode': a.rfidCode,
  'secondaryRfidCode': a.secondaryRfidCode,
  'officialAnimalId': a.officialAnimalId,
  'sex': a.sex,
  'breed': a.breed,
  'ageMonths': a.ageMonths,
  'lot': a.lot,
  'status': a.status.name,
  'lastWeightKg': a.lastWeightKg,
  'gmdKgDay': a.gmdKgDay,
  'withdrawalUntil': a.withdrawalUntil?.toIso8601String(),
  'paddockId': a.paddockId,
  'damId': a.damId,
  'birthDate': a.birthDate?.toIso8601String().substring(0, 10),
  'brucellosisVaccinatedAt': a.brucellosisVaccinatedAt?.toIso8601String(),
  'weanedAt': a.weanedAt?.toIso8601String(),
};

Animal _animalFromCache(Map<String, Object?> j) => Animal(
  animalId: j['animalId'] as String,
  visualTagNumber: j['visualTagNumber'] as String,
  rfidCode: j['rfidCode'] as String,
  secondaryRfidCode: j['secondaryRfidCode'] as String?,
  officialAnimalId: j['officialAnimalId'] as String?,
  sex: j['sex'] as String,
  breed: j['breed'] as String,
  ageMonths: (j['ageMonths'] as num?)?.toInt(),
  lot: j['lot'] as String,
  status: LifecycleStatus.values.firstWhere(
    (s) => s.name == j['status'],
    orElse: () => LifecycleStatus.active,
  ),
  lastWeightKg: (j['lastWeightKg'] as num?)?.toDouble() ?? 0,
  gmdKgDay: (j['gmdKgDay'] as num?)?.toDouble() ?? 0,
  withdrawalUntil: j['withdrawalUntil'] == null
      ? null
      : DateTime.parse(j['withdrawalUntil'] as String),
  paddockId: j['paddockId'] as String?,
  damId: j['damId'] as String?,
  birthDate: parseDateOnly(j['birthDate']),
  brucellosisVaccinatedAt: j['brucellosisVaccinatedAt'] == null
      ? null
      : DateTime.parse(j['brucellosisVaccinatedAt'] as String),
  weanedAt: j['weanedAt'] == null
      ? null
      : DateTime.parse(j['weanedAt'] as String),
);

Map<String, Object?> _productToCache(VetProduct p) => {
  'code': p.code,
  'name': p.name,
  'kind': p.kind,
  'activeIngredient': p.activeIngredient,
  'withdrawalSlaughterDays': p.withdrawalSlaughterDays,
  'withdrawalMilkDays': p.withdrawalMilkDays,
  'target': p.target,
};

VetProduct _productFromCache(Map<String, Object?> j) => VetProduct(
  code: j['code'] as String,
  name: j['name'] as String,
  kind: j['kind'] as String?,
  activeIngredient: j['activeIngredient'] as String?,
  withdrawalSlaughterDays: (j['withdrawalSlaughterDays'] as num?)?.toInt() ?? 0,
  withdrawalMilkDays: (j['withdrawalMilkDays'] as num?)?.toInt() ?? 0,
  target: j['target'] as String?,
);

Map<String, Object?> _paddockToCache(Paddock p) => {
  'id': p.id,
  'name': p.name,
  'areaHa': p.areaHa,
  'animalCount': p.animalCount,
  'alertCount': p.alertCount,
  // O contorno vai para o cache: sem ele o mapa da propriedade ficaria
  // vazio justamente quando não há rede, que é quando o operador está no
  // campo precisando dele.
  'boundary': p.boundary,
  'version': p.version,
};

Paddock _paddockFromCache(Map<String, Object?> j) => Paddock(
  id: j['id'] as String,
  name: j['name'] as String,
  areaHa: (j['areaHa'] as num?)?.toDouble() ?? 0,
  animalCount: (j['animalCount'] as num?)?.toInt() ?? 0,
  alertCount: (j['alertCount'] as num?)?.toInt() ?? 0,
  boundary: ((j['boundary'] as List?) ?? const [])
      .map((pair) => (pair as List).map((v) => (v as num).toDouble()).toList())
      .toList(),
  version: (j['version'] as num?)?.toInt() ?? 1,
);

Map<String, Object?> _shipmentToCache(Shipment s) => {
  'shipmentId': s.shipmentId,
  'purpose': s.purpose,
  'destinationPropertyId': s.destinationPropertyId,
  'status': s.status,
  'animalCount': s.animalCount,
  'receivedCount': s.receivedCount,
  'discrepancyCount': s.discrepancyCount,
  'vehiclePlate': s.vehiclePlate,
  'gtaNumber': s.gtaNumber,
};

Shipment _shipmentFromCache(Map<String, Object?> j) => Shipment(
  shipmentId: j['shipmentId'] as String,
  purpose: j['purpose'] as String,
  destinationPropertyId: j['destinationPropertyId'] as String?,
  status: j['status'] as String,
  animalCount: (j['animalCount'] as num?)?.toInt() ?? 0,
  receivedCount: (j['receivedCount'] as num?)?.toInt() ?? 0,
  discrepancyCount: (j['discrepancyCount'] as num?)?.toInt() ?? 0,
  vehiclePlate: j['vehiclePlate'] as String?,
  gtaNumber: j['gtaNumber'] as String?,
);
