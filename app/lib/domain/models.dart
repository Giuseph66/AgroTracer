/// Modelos de domínio do app de campo — espelham o Documento 4 (Modelo de
/// Domínio) e o Documento 8 (estados de sincronização). As telas consomem o
/// contrato real da API e o cache local preserva o mesmo formato offline.
library;

/// Estados de sincronização de um evento (Doc 8 §5).
enum SyncState {
  localDraft('Rascunho'),
  pendingSync('Aguardando envio'),
  syncing('Enviando'),
  acceptedByApi('Recebido'),
  pendingBlockchain('Recebido'),
  confirmedOnBlockchain('Comprovado'),
  rejectedByApi('Não aceito'),
  conflict('Precisa de você');

  const SyncState(this.label);
  final String label;
}

/// Ciclo de vida derivado do animal (Doc 4 §4.1).
enum LifecycleStatus {
  active('Ativo'),
  inTransit('Em trânsito'),
  quarantined('Quarentena'),
  slaughtered('Abatido'),
  dead('Óbito'),
  closed('Saiu da fazenda');

  const LifecycleStatus(this.label);
  final String label;
}

/// Tipos de evento usados nas telas desta fase (subconjunto do Doc 5).
enum EventKind {
  registerAnimal('Registro do animal'),
  linkIdentifier('Identificador vinculado'),
  reidentification('Troca de brinco'),
  correctRegistration('Correção cadastral'),
  weighing('Pesagem'),
  lotChange('Troca de lote'),
  paddockChange('Troca de piquete'),
  vaccination('Vacinação'),
  exam('Exame'),
  diagnosis('Diagnóstico'),
  treatment('Tratamento'),
  withdrawalPeriod('Carência'),
  quarantine('Quarentena'),
  release('Liberação'),
  calving('Parto'),
  offspringLink('Vínculo de cria'),
  propertyEntry('Entrada na propriedade'),
  propertyExit('Saída da propriedade'),
  shipmentDispatched('Embarque expedido'),
  shipmentReceived('Embarque recebido'),
  gtaRegistered('GTA registrada'),
  death('Morte'),
  shipmentCancelled('Embarque cancelado'),
  shipmentCheckpoint('Aviso da viagem'),
  bodyScore('Nota do corpo'),
  dietChange('Troca de comida'),
  documentAttached('Papel guardado'),
  breeding('Cobertura'),
  insemination('Inseminação'),
  pregnancyCheck('Exame de prenhez'),
  slaughter('Abate'),
  carcassCreated('Carcaça'),
  fieldNotice('Aviso do campo'),
  troughReading('Leitura de cocho'),
  paddockCount('Contagem do pasto'),
  paddockRound('Ronda do pasto'),
  rainReading('Chuva'),
  heatObserved('Cio'),
  weaning('Desmame'),
  supplyPlaced('Sal ou ração'),
  corrected('Correção');

  const EventKind(this.label);
  final String label;

  /// Nome do tipo no contrato da API (Doc 5 §3) — SCREAMING_SNAKE_CASE.
  String get wireName => switch (this) {
    EventKind.registerAnimal => 'REGISTER_ANIMAL',
    EventKind.linkIdentifier => 'LINK_IDENTIFIER',
    EventKind.reidentification => 'REIDENTIFICATION',
    EventKind.correctRegistration => 'CORRECT_REGISTRATION',
    EventKind.weighing => 'WEIGHING',
    EventKind.lotChange => 'LOT_CHANGE',
    EventKind.paddockChange => 'PADDOCK_CHANGE',
    EventKind.vaccination => 'VACCINATION',
    EventKind.exam => 'EXAM',
    EventKind.diagnosis => 'DIAGNOSIS',
    EventKind.treatment => 'TREATMENT',
    EventKind.withdrawalPeriod => 'WITHDRAWAL_PERIOD',
    EventKind.quarantine => 'QUARANTINE',
    EventKind.release => 'RELEASE',
    EventKind.calving => 'CALVING',
    EventKind.offspringLink => 'OFFSPRING_LINK',
    EventKind.propertyEntry => 'PROPERTY_ENTRY',
    EventKind.propertyExit => 'PROPERTY_EXIT',
    EventKind.shipmentDispatched => 'SHIPMENT_DISPATCHED',
    EventKind.shipmentReceived => 'SHIPMENT_RECEIVED',
    EventKind.gtaRegistered => 'GTA_REGISTERED',
    EventKind.death => 'DEATH',
    EventKind.shipmentCancelled => 'SHIPMENT_CANCELLED',
    EventKind.shipmentCheckpoint => 'SHIPMENT_CHECKPOINT',
    EventKind.bodyScore => 'BODY_SCORE',
    EventKind.dietChange => 'DIET_CHANGE',
    EventKind.documentAttached => 'DOCUMENT_ATTACHED',
    EventKind.breeding => 'BREEDING',
    EventKind.insemination => 'INSEMINATION',
    EventKind.pregnancyCheck => 'PREGNANCY_CHECK',
    EventKind.slaughter => 'SLAUGHTER',
    EventKind.carcassCreated => 'CARCASS_CREATED',
    EventKind.fieldNotice => 'FIELD_NOTICE',
    EventKind.troughReading => 'TROUGH_READING',
    EventKind.paddockCount => 'PADDOCK_COUNT',
    EventKind.paddockRound => 'PADDOCK_ROUND',
    EventKind.rainReading => 'RAIN_READING',
    EventKind.heatObserved => 'HEAT_OBSERVED',
    EventKind.weaning => 'WEANING',
    EventKind.supplyPlaced => 'SUPPLY_PLACED',
    EventKind.corrected => 'CORRECTED',
  };

  static EventKind? fromWire(String wire) {
    for (final k in EventKind.values) {
      if (k.wireName == wire) return k;
    }
    return null;
  }
}

/// Aviso do campo que ainda não foi resolvido (`GET /v1/notices`). Só leitura
/// no app.
class FieldNotice {
  const FieldNotice({
    required this.id,
    required this.kind,
    required this.occurredAt,
    this.note,
    this.reportedBy,
    this.animalId,
    this.visualTagNumber,
    this.paddockName,
  });

  factory FieldNotice.fromJson(Map<String, Object?> j) => FieldNotice(
    id: j['id'] as String,
    kind: j['kind'] as String,
    occurredAt: DateTime.parse(j['occurredAt'] as String).toLocal(),
    note: j['note'] as String?,
    reportedBy: j['reportedBy'] as String?,
    animalId: j['animalId'] as String?,
    visualTagNumber: j['visualTagNumber'] as String?,
    paddockName: j['paddockName'] as String?,
  );

  final String id;

  /// Tipo como a API manda (SICK, NO_WATER...).
  final String kind;
  final DateTime occurredAt;
  final String? note;
  final String? reportedBy;
  final String? animalId;
  final String? visualTagNumber;
  final String? paddockName;

  Map<String, Object?> toJson() => {
    'id': id,
    'kind': kind,
    'occurredAt': occurredAt.toUtc().toIso8601String(),
    'note': note,
    'reportedBy': reportedBy,
    'animalId': animalId,
    'visualTagNumber': visualTagNumber,
    'paddockName': paddockName,
  };
}

/// Aviso que a própria pessoa mandou, com o que aconteceu depois
/// (`GET /v1/notices/mine`): se viram, a última resposta e se foi resolvido.
class MyNotice {
  const MyNotice({
    required this.notice,
    this.seenAt,
    this.resolvedAt,
    this.resolvedBy,
    this.resolutionNote,
    this.replyAuthor,
    this.replyBody,
    this.replyAt,
  });

  factory MyNotice.fromJson(Map<String, Object?> j) {
    DateTime? at(Object? raw) =>
        raw == null ? null : DateTime.parse(raw as String).toLocal();
    // O que a própria pessoa escreveu não é resposta para ela.
    final answers = ((j['talk'] as List?) ?? const [])
        .whereType<Map>()
        .where((m) => m['authorId'] != j['reportedById'])
        .toList();
    final last = answers.isEmpty ? null : answers.last;
    return MyNotice(
      notice: FieldNotice.fromJson(j),
      seenAt: at(j['seenAt']),
      resolvedAt: at(j['resolvedAt']),
      resolvedBy: j['resolvedBy'] as String?,
      resolutionNote: j['resolutionNote'] as String?,
      replyAuthor: (last?['author'] ?? j['replyAuthor']) as String?,
      replyBody: (last?['body'] ?? j['replyBody']) as String?,
      replyAt: at(last?['createdAt'] ?? j['replyAt']),
    );
  }

  final FieldNotice notice;
  final DateTime? seenAt;
  final DateTime? resolvedAt;
  final String? resolvedBy;
  final String? resolutionNote;
  final String? replyAuthor;
  final String? replyBody;
  final DateTime? replyAt;

  /// Há o que contar a quem avisou. Resolvido sai da tela depois de uma semana.
  bool isNews(DateTime now) => resolvedAt != null
      ? now.difference(resolvedAt!).inDays < 7
      : seenAt != null || replyBody != null;

  Map<String, Object?> toJson() => {
    ...notice.toJson(),
    'seenAt': seenAt?.toUtc().toIso8601String(),
    'resolvedAt': resolvedAt?.toUtc().toIso8601String(),
    'resolvedBy': resolvedBy,
    'resolutionNote': resolutionNote,
    'replyAuthor': replyAuthor,
    'replyBody': replyBody,
    'replyAt': replyAt?.toUtc().toIso8601String(),
  };
}

class Animal {
  const Animal({
    required this.animalId,
    required this.visualTagNumber,
    required this.rfidCode,
    this.secondaryRfidCode,
    this.officialAnimalId,
    required this.sex,
    required this.breed,
    this.ageMonths,
    required this.lot,
    required this.status,
    required this.lastWeightKg,
    required this.gmdKgDay,
    this.withdrawalUntil,
    this.paddockId,
    this.damId,
    this.birthDate,
    this.brucellosisVaccinatedAt,
    this.weanedAt,
  });

  final String animalId;
  final String visualTagNumber;
  final String rfidCode;

  /// Segundo chip do brinco de dupla frequência; nulo quando só há um.
  final String? secondaryRfidCode;
  final String? officialAnimalId;
  final String sex; // 'M' | 'F'
  final String breed;

  /// Nulo quando não há data de nascimento: idade desconhecida não é zero.
  final int? ageMonths;
  final String lot;
  final LifecycleStatus status;
  final double lastWeightKg;
  final double gmdKgDay;
  final DateTime? withdrawalUntil;
  final String? paddockId;
  final String? damId;

  /// Só a data (sem hora). Nulo em quem não a tem cadastrada e em cache antigo.
  final DateTime? birthDate;

  /// Última dose de produto com alvo BRUCELLOSIS, como o servidor conhece.
  final DateTime? brucellosisVaccinatedAt;

  /// Desmame anotado, como o servidor conhece.
  final DateTime? weanedAt;

  /// Qualquer um dos dois chips é o mesmo animal (R3).
  bool hasChip(String code) {
    String bare(String value) => value.replaceAll(' ', '');
    final wanted = bare(code);
    return wanted.isNotEmpty &&
        (bare(rfidCode) == wanted || bare(secondaryRfidCode ?? '') == wanted);
  }

  String get shortDescription => [
    sex,
    breed,
    if (ageMonths != null) '$ageMonths m',
    lot,
  ].where((part) => part.isNotEmpty).join(' · ');

  /// Está na fazenda e pode ser manejado agora (R14).
  bool get isOnFarm =>
      status == LifecycleStatus.active || status == LifecycleStatus.quarantined;

  bool get inWithdrawal =>
      withdrawalUntil != null && withdrawalUntil!.isAfter(DateTime.now());

  Animal copyWith({
    String? visualTagNumber,
    String? rfidCode,
    LifecycleStatus? status,
    double? lastWeightKg,
    DateTime? withdrawalUntil,
    String? paddockId,
    String? officialAnimalId,
  }) => Animal(
    animalId: animalId,
    visualTagNumber: visualTagNumber ?? this.visualTagNumber,
    rfidCode: rfidCode ?? this.rfidCode,
    secondaryRfidCode: secondaryRfidCode,
    officialAnimalId: officialAnimalId ?? this.officialAnimalId,
    sex: sex,
    breed: breed,
    ageMonths: ageMonths,
    lot: lot,
    status: status ?? this.status,
    lastWeightKg: lastWeightKg ?? this.lastWeightKg,
    gmdKgDay: gmdKgDay,
    withdrawalUntil: withdrawalUntil ?? this.withdrawalUntil,
    paddockId: paddockId ?? this.paddockId,
    damId: damId,
    birthDate: birthDate,
    brucellosisVaccinatedAt: brucellosisVaccinatedAt,
    weanedAt: weanedAt,
  );
}

/// "AAAA-MM-DD" (ou o começo de um ISO completo) como data de calendário. A
/// hora e o fuso são descartados: nascimento é um dia, não um instante.
DateTime? parseDateOnly(Object? value) {
  if (value is! String || value.length < 10) return null;
  final day = DateTime.tryParse(value.substring(0, 10));
  return day == null ? null : DateTime(day.year, day.month, day.day);
}

/// Meses completos pelo calendário, de [birth] até [day]. A mesma conta do site
/// (`completedMonths`): quem nasceu no dia 31 completa o mês no dia 1 seguinte
/// quando o mês é mais curto.
int completedMonths(DateTime birth, DateTime day) =>
    (day.year - birth.year) * 12 +
    day.month -
    birth.month -
    (day.day < birth.day ? 1 : 0);

/// O primeiro dia em que [birth] tem [months] meses completos.
DateTime completesMonths(DateTime birth, int months) {
  final lastDay = DateTime(birth.year, birth.month + months + 1, 0).day;
  return birth.day <= lastDay
      ? DateTime(birth.year, birth.month + months, birth.day)
      : DateTime(birth.year, birth.month + months + 1);
}

/// Idade da vacina contra brucelose: de completar 3 meses até a véspera de
/// completar 8.
bool inBrucellosisAge(DateTime birth, DateTime day) {
  final months = completedMonths(birth, day);
  return months >= 3 && months < 8;
}

class AnimalRelation {
  const AnimalRelation({
    required this.relation,
    required this.animalId,
    required this.visualTagNumber,
    required this.sex,
    required this.breed,
  });

  final String relation;
  final String animalId;
  final String visualTagNumber;
  final String sex;
  final String breed;
}

class VetProduct {
  const VetProduct({
    required this.code,
    required this.name,
    this.kind,
    this.activeIngredient,
    required this.withdrawalSlaughterDays,
    required this.withdrawalMilkDays,
    this.target,
  });

  final String code;
  final String name;

  /// Tipo do catálogo da API (VACCINE, DEWORMER, MEDICINE); nulo em cache antigo.
  final String? kind;
  final String? activeIngredient;
  final int withdrawalSlaughterDays;
  final int withdrawalMilkDays;

  /// Doença que o catálogo marcou (hoje só BRUCELLOSIS); nulo nos demais.
  final String? target;

  String get withdrawalLabel => withdrawalSlaughterDays == 0
      ? 'sem carência de abate'
      : '$withdrawalSlaughterDays dias de carência';
}

class Paddock {
  const Paddock({
    required this.id,
    required this.name,
    required this.areaHa,
    required this.animalCount,
    required this.alertCount,
    this.boundary = const [],
    this.version = 1,
  });

  final String id;
  final String name;
  final double areaHa;
  final int animalCount;
  final int alertCount;

  /// Contorno do piquete: pares `[longitude, latitude]`, na ordem do GeoJSON
  /// devolvido pela API. Vazio quando a geometria não foi carregada — nesse
  /// caso a área não pode ser desenhada no mapa, só listada.
  final List<List<double>> boundary;

  /// Versão da geometria. Editar o contorno cria a versão seguinte e arquiva
  /// a anterior; o número é o que permite conferir qual desenho valia quando
  /// um animal estava aqui.
  final int version;

  bool get hasAlert => alertCount > 0;
  bool get hasBoundary => boundary.length >= 3;
}

class PaddockAnimal {
  const PaddockAnimal({
    required this.animalId,
    required this.sex,
    required this.breed,
    required this.visualTagNumber,
    required this.lifecycleStatus,
    this.withdrawalUntil,
    required this.lastWeightKg,
  });

  final String animalId;
  final String sex;
  final String breed;
  final String visualTagNumber;
  final String lifecycleStatus;
  final DateTime? withdrawalUntil;
  final double lastWeightKg;

  bool get hasAlert =>
      lifecycleStatus == 'QUARANTINED' || withdrawalUntil != null;
}

class Shipment {
  const Shipment({
    required this.shipmentId,
    required this.purpose,
    required this.status,
    required this.animalCount,
    required this.receivedCount,
    required this.discrepancyCount,
    this.destinationPropertyId,
    this.vehiclePlate,
    this.gtaNumber,
  });

  final String shipmentId;
  final String purpose;
  final String status;
  final int animalCount;
  final int receivedCount;
  final int discrepancyCount;
  final String? destinationPropertyId;
  final String? vehiclePlate;
  final String? gtaNumber;

  /// Caminhão a caminho de [propertyId]; o que saiu daqui não se confere aqui.
  bool isArrivingAt(String propertyId) =>
      status == 'DISPATCHED' && destinationPropertyId == propertyId;
}

class ShipmentAnimal {
  const ShipmentAnimal({
    required this.animalId,
    this.visualTagNumber,
    this.rfidCode,
    this.secondaryRfidCode,
    required this.received,
    this.discrepancy,
  });

  final String animalId;
  final String? visualTagNumber;
  final String? rfidCode;

  /// Segundo chip do brinco de dupla frequência.
  final String? secondaryRfidCode;
  final bool received;
  final String? discrepancy;

  String get label => visualTagNumber ?? rfidCode ?? animalId.substring(0, 8);
}

class ShipmentDetail {
  const ShipmentDetail({
    required this.shipmentId,
    required this.status,
    this.gtaNumber,
    this.gtaUf,
    required this.animals,
  });

  final String shipmentId;
  final String status;
  final String? gtaNumber;
  final String? gtaUf;
  final List<ShipmentAnimal> animals;
}

class AnimalIdentifier {
  const AnimalIdentifier({
    required this.id,
    required this.type,
    this.rfidCode,
    this.visualTagNumber,
    this.officialNumber,
    required this.active,
    required this.linkedAt,
    this.unlinkedAt,
    this.unlinkReason,
  });

  final String id;
  final String type;
  final String? rfidCode;
  final String? visualTagNumber;
  final String? officialNumber;
  final bool active;
  final DateTime linkedAt;
  final DateTime? unlinkedAt;
  final String? unlinkReason;

  String get label =>
      rfidCode ?? visualTagNumber ?? officialNumber ?? 'sem valor';
}

class TraceEvent {
  const TraceEvent({
    required this.eventId,
    required this.kind,
    required this.occurredAt,
    required this.syncState,
    required this.actor,
    this.detail,
    this.flagged = false,
  });

  final String eventId;
  final EventKind kind;
  final DateTime occurredAt;
  final SyncState syncState;
  final String actor;
  final String? detail;
  final bool flagged;
}

class SyncQueueItem {
  const SyncQueueItem({
    required this.eventId,
    required this.kind,
    required this.subject,
    required this.state,
    required this.recordedAt,
    this.errorCode,
  });

  final String eventId;
  final EventKind kind;
  final String subject; // brinco visual ou lote
  final SyncState state;
  final DateTime recordedAt;
  final String? errorCode;
}
