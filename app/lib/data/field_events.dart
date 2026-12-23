/// Os fatos do curral que mais de uma tela grava: o evento e o efeito local
/// dele num lugar só, para a passada gravar exatamente o que as telas de um
/// serviço só gravam (Doc 20 §9).
library;

import 'package:flutter/foundation.dart';

import '../core/services.dart';
import '../core/sync/outbox.dart';
import '../domain/models.dart';
import 'herd_repository.dart';

/// Um fato pronto para a fila e o que ele muda no aparelho até o servidor
/// recalcular.
class FieldEvent {
  const FieldEvent(this.draft, [this.apply]);

  final EventDraft draft;
  final void Function(HerdRepository herd, OutboxEntry entry)? apply;
}

/// Grava os fatos juntos (todos ou nenhum) e só então aplica o efeito local.
/// Só lança se nada foi gravado: quem chama pode mandar gravar de novo.
List<OutboxEntry> recordFieldEvents(
  AppServices services,
  List<FieldEvent> events,
) {
  final entries = services.outbox.enqueueAll([for (final e in events) e.draft]);
  for (var i = 0; i < entries.length; i++) {
    try {
      events[i].apply?.call(services.herd, entries[i]);
    } catch (error) {
      // Já está na fila: o servidor recalcula o que a tela não mostrou.
      debugPrint('Efeito local de ${entries[i].kind.wireName}: $error');
    }
  }
  return entries;
}

FieldEvent _onAnimal(
  Animal animal,
  EventKind kind,
  Map<String, Object?> payload, {
  String? label,
  void Function(HerdRepository herd, OutboxEntry entry)? apply,
}) => FieldEvent(
  EventDraft(
    kind: kind,
    subjectId: animal.animalId,
    animalId: animal.animalId,
    subjectLabel: label ?? 'Brinco ${animal.visualTagNumber}',
    payload: payload,
  ),
  apply,
);

FieldEvent weighingEvent(Animal animal, double kg) => _onAnimal(
  animal,
  EventKind.weighing,
  {'weightKg': kg, 'weightSource': 'MANUAL'},
  apply: (herd, _) => herd.applyLocalWeighing(animal.animalId, kg),
);

/// [dose] como digitada, em mililitros; [batchId] liga a aplicação coletiva.
FieldEvent vaccinationEvent(
  Animal animal,
  VetProduct product, {
  required String dose,
  required String? route,
  required String batchId,
  String lot = '',
}) => _onAnimal(
  animal,
  EventKind.vaccination,
  {
    'productRef': product.code,
    'dosage': '$dose ml',
    'route': route,
    'batchNumber': lot.isEmpty ? null : lot,
    'batchId': batchId,
  },
  apply: (herd, entry) {
    if (product.withdrawalSlaughterDays <= 0) return;
    herd.applyLocalWithdrawal(
      animal.animalId,
      entry.envelope.occurredAt.add(
        Duration(days: product.withdrawalSlaughterDays),
      ),
    );
  },
);

FieldEvent paddockEvent(Animal animal, Paddock destination, String batchId) =>
    _onAnimal(
      animal,
      EventKind.paddockChange,
      {'paddockId': destination.id, 'batchId': batchId},
      label: 'Brinco ${animal.visualTagNumber} → ${destination.name}',
      apply: (herd, _) =>
          herd.applyLocalPaddock(animal.animalId, destination.id),
    );

/// Nota de 1 (muito magro) a 5 (muito gordo), como no site (ERR-MAN-001).
FieldEvent bodyScoreEvent(Animal animal, int score) =>
    _onAnimal(animal, EventKind.bodyScore, {'score': score});

/// [result]: PREGNANT ou OPEN, só em fêmea (ERR-REP-001).
FieldEvent pregnancyEvent(Animal animal, String result) =>
    _onAnimal(animal, EventKind.pregnancyCheck, {'result': result});

FieldEvent breedingEvent(Animal cow, Animal bull) =>
    _onAnimal(cow, EventKind.breeding, {'sireAnimalId': bull.animalId});

/// Só em fêmea. [at] nulo é agora; o sinal é opcional e fica fora do payload.
FieldEvent heatEvent(Animal cow, {String? sign, DateTime? at}) => FieldEvent(
  EventDraft(
    kind: EventKind.heatObserved,
    subjectId: cow.animalId,
    animalId: cow.animalId,
    subjectLabel: 'Brinco ${cow.visualTagNumber}',
    occurredAt: at,
    payload: {'sign': ?sign},
  ),
);

/// Só a data: pasto novo e peso vão em [paddockEvent] e [weighingEvent].
FieldEvent weaningEvent(Animal calf) =>
    _onAnimal(calf, EventKind.weaning, const {});

/// Já desmamado: o servidor sabe, ou o desmame está na fila do aparelho.
bool hasWeaned(Animal animal, Outbox outbox) =>
    animal.weanedAt != null ||
    _standing(
      outbox,
      EventKind.weaning,
    ).any((e) => e.envelope.animalId == animal.animalId);

/// Nota do cocho: fato do pasto, sem animal. O que é opcional fica fora do
/// payload: a API recusa nulo (ERR-COC-001).
FieldEvent troughEvent(
  Paddock paddock, {
  required num score,
  required String meaning,
  required String moment,
  num? adjustPct,
  double? offeredKg,
  DateTime? occurredAt,
}) => FieldEvent(
  EventDraft(
    kind: EventKind.troughReading,
    subjectId: paddock.id,
    subjectType: 'PADDOCK',
    subjectLabel: 'Cocho de ${paddock.name}',
    occurredAt: occurredAt,
    payload: {
      'paddockId': paddock.id,
      'score': score,
      'meaning': meaning,
      'adjustPct': ?adjustPct,
      'moment': moment,
      'offeredKg': ?offeredKg,
    },
  ),
);

/// [number] são os 15 algarismos, sem espaço (contrato da API, ERR-IDF-002).
FieldEvent officialNumberEvent(Animal animal, String number) => _onAnimal(
  animal,
  EventKind.linkIdentifier,
  {'officialNumber': number},
  apply: (herd, _) => herd.applyLocalIdentifier(
    animal.animalId,
    // Mesmo agrupamento com que o número chega do servidor.
    officialAnimalId: '${number.substring(0, 3)} ${number.substring(3)}',
  ),
);

/// SISBOV: 15 algarismos começando em 076.
final officialNumberFormat = RegExp(r'^076\d{12}$');

String _bare(String value) => value.replaceAll(' ', '');

/// Fatos da fila que ainda podem valer: recusado ou em conflito não conta.
Iterable<OutboxEntry> _standing(Outbox outbox, EventKind kind) =>
    outbox.entries.where((e) => e.kind == kind && !e.needsAttention);

/// Os 15 algarismos em grupos, para conferir com o brinco na mão.
String groupOfficial(String digits) => [
  if (digits.isNotEmpty)
    digits.substring(0, digits.length < 3 ? digits.length : 3),
  for (var i = 3; i < digits.length; i += 4)
    digits.substring(i, i + 4 < digits.length ? i + 4 : digits.length),
].join(' ');

/// Número oficial do animal, contando o que ainda está na fila: a atualização
/// vinda do servidor não conhece o que não subiu. Só os algarismos.
String? officialNumberOf(Animal animal, Outbox outbox) {
  final known = animal.officialAnimalId;
  if (known != null && _bare(known).isNotEmpty) return _bare(known);
  for (final entry in _standing(outbox, EventKind.linkIdentifier)) {
    if (entry.envelope.animalId != animal.animalId) continue;
    final number = entry.envelope.payload['officialNumber'];
    if (number is String) return number;
  }
  return null;
}

/// Outro animal, neste aparelho, que já usa [number].
Animal? officialNumberOwner(
  String number,
  Animal animal,
  HerdRepository herd,
  Outbox outbox,
) {
  for (final other in herd.animals) {
    if (other.animalId != animal.animalId &&
        officialNumberOf(other, outbox) == number) {
      return other;
    }
  }
  return null;
}

const brucellosisTarget = 'BRUCELLOSIS';

/// Vacina de brucelose é só de fêmea.
bool brucellosisBlocksMale(VetProduct? product, Animal animal) =>
    product?.target == brucellosisTarget && animal.sex == 'M';

/// Já tem a vacina: o servidor sabe, ou ela está na fila do aparelho.
bool hasBrucellosisDose(Animal animal, HerdRepository herd, Outbox outbox) {
  if (animal.brucellosisVaccinatedAt != null) return true;
  final codes = {
    for (final p in herd.vetProducts)
      if (p.target == brucellosisTarget) p.code,
  };
  return _standing(outbox, EventKind.vaccination).any(
    (e) =>
        e.envelope.animalId == animal.animalId &&
        codes.contains(e.envelope.payload['productRef']),
  );
}
