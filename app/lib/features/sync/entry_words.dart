import 'package:flutter/material.dart';

import '../../core/sync/outbox.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';

/// O registro da fila dito em palavras de curral.

String heldForOthersText(int n) => n == 1
    ? '1 registro de outra pessoa espera ela entrar'
    : '$n registros de outra pessoa esperam ela entrar';

String kindWord(EventKind kind) => switch (kind) {
  EventKind.registerAnimal => 'Animal novo',
  EventKind.linkIdentifier => 'Brinco ou chip colocado',
  EventKind.paddockChange => 'Troca de pasto',
  EventKind.correctRegistration => 'Correção',
  EventKind.calving => 'Parto',
  EventKind.offspringLink => 'Mãe do bezerro',
  EventKind.gtaRegistered => 'Guia de transporte',
  _ => kind.label,
};

IconData kindIcon(EventKind kind) => switch (kind) {
  EventKind.weighing || EventKind.corrected => TaIcons.scale,
  EventKind.vaccination => TaIcons.needle,
  EventKind.treatment => TaIcons.pill,
  EventKind.withdrawalPeriod => Icons.timer_outlined,
  EventKind.exam => TaIcons.bottle,
  EventKind.diagnosis || EventKind.quarantine => TaIcons.sickness,
  EventKind.reidentification || EventKind.linkIdentifier => TaIcons.tag,
  EventKind.calving ||
  EventKind.offspringLink ||
  EventKind.breeding ||
  EventKind.insemination ||
  EventKind.pregnancyCheck ||
  EventKind.weaning => TaIcons.calf,
  EventKind.heatObserved => Icons.local_fire_department_outlined,
  EventKind.paddockChange => TaIcons.fence,
  EventKind.shipmentDispatched ||
  EventKind.shipmentReceived ||
  EventKind.gtaRegistered => TaIcons.truck,
  EventKind.death => TaIcons.skull,
  EventKind.fieldNotice => Icons.campaign_outlined,
  EventKind.troughReading ||
  EventKind.dietChange ||
  EventKind.supplyPlaced => TaIcons.trough,
  EventKind.paddockCount => TaIcons.cow,
  EventKind.paddockRound => TaIcons.fence,
  EventKind.rainReading => Icons.water_drop,
  EventKind.shipmentCheckpoint || EventKind.shipmentCancelled => TaIcons.truck,
  _ => TaIcons.cow,
};

/// Número do brinco em `subjectLabel`; embarque e afins não têm.
String? entryTag(OutboxEntry entry) =>
    RegExp(r'^Brinco (\S+)').firstMatch(entry.subjectLabel)?.group(1);

const _months = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

String whenWords(DateTime at, {DateTime? now}) {
  final n = now ?? DateTime.now();
  final days = DateTime.utc(
    n.year,
    n.month,
    n.day,
  ).difference(DateTime.utc(at.year, at.month, at.day)).inDays;
  final day = switch (days) {
    0 => 'Hoje',
    1 => 'Ontem',
    _ => '${at.day} de ${_months[at.month - 1]}',
  };
  final part = at.hour < 12
      ? 'de manhã'
      : at.hour < 18
      ? 'de tarde'
      : 'de noite';
  String two(int v) => v.toString().padLeft(2, '0');
  return '$day $part, ${two(at.hour)}:${two(at.minute)}';
}

const _callSupport = 'Chame quem cuida do site.';

/// Traduz a recusa da API (`events.service.ts`, Doc 8 §7) em o que houve e o
/// que fazer. O mesmo código muda de sentido conforme o registro e o detalhe.
({String why, String todo}) explainRefusal(OutboxEntry entry) {
  final detail = entry.errorDetail ?? '';
  return switch (entry.errorCode) {
    'IDENTIFIER_TAKEN' => (
      why: detail.startsWith('número oficial')
          ? 'Esse número oficial já é de outro animal.'
          : detail.startsWith('RFID')
          ? 'Esse chip já é de outro animal.'
          : 'Esse animal já tem brinco, ou o número já é de outro.',
      todo: 'Confira o brinco no animal.',
    ),
    'SUBJECT_UNKNOWN'
        when entry.kind == EventKind.fieldNotice &&
            entry.envelope.animalId == null =>
      (why: 'O sistema não achou esta fazenda.', todo: _callSupport),
    'SUBJECT_UNKNOWN' => (
      why: detail.startsWith('embarque')
          ? 'O sistema não achou esse embarque.'
          : 'O sistema não conhece esse animal.',
      todo: _callSupport,
    ),
    'PROPERTY_INACTIVE' => (
      why: 'Essa fazenda está desativada.',
      todo: _callSupport,
    ),
    'SUBJECT_CLOSED' => (
      why: 'Esse animal já saiu do rebanho.',
      todo: 'Confira o brinco. Se estiver certo, chame quem cuida do site.',
    ),
    'ERR-MOV-001' when detail.contains('bloqueio') => (
      why: 'Tem animal de carência ou quarentena. Não pode ir para o abate.',
      todo: 'Separe o animal. $_callSupport',
    ),
    'ERR-MOV-001' => (
      why: entry.kind == EventKind.shipmentDispatched
          ? 'Tem animal que já está em viagem.'
          : 'Esse animal está em viagem.',
      todo: _callSupport,
    ),
    'ERR-MOV-002' => (
      why: 'O embarque ficou sem nenhum animal.',
      todo: 'Faça o embarque de novo.',
    ),
    'ERR-MOV-003' => (why: 'Esse embarque já foi fechado.', todo: _callSupport),
    'ERR-MOV-004' => (
      why: 'A guia está sem número ou sem estado.',
      todo: 'Anote a guia de novo.',
    ),
    'ERR-MOV-005' => (
      why: 'Esse caminhão vai para outra fazenda.',
      todo: 'Quem recebe é a fazenda de destino.',
    ),
    'ERR-MOV-006' => (
      why: 'Esse embarque já estava registrado.',
      todo: 'Não registre de novo.',
    ),
    'ERR-MOV-007' => (
      why: 'O destino do embarque não está certo.',
      todo: 'Faça o embarque de novo no site.',
    ),
    'ERR-MOV-008' => (
      why: 'Parceiro, caminhão ou motorista fora do cadastro.',
      todo: _callSupport,
    ),
    'ERR-MOV-009' => (
      why: detail.isEmpty ? 'Falta uma coisa para o caminhão sair.' : detail,
      todo: 'Quem cuida do site completa o embarque.',
    ),
    'ERR-MOV-010' => (
      why: 'A lista do caminhão mudou.',
      todo: 'Abra "Carregar o caminhão", atualize e confira de novo.',
    ),
    'ERR-GTA-001' => (
      why: 'Essa guia já está em outro embarque.',
      todo: 'Confira o número na guia de papel.',
    ),
    'ERR-REP-001' => (
      why: 'O sexo do animal não combina. A mãe tem que ser fêmea.',
      todo: 'Confira o brinco. $_callSupport',
    ),
    'ERR-SAN-004' => (
      why: 'A quarentena desse animal já está assim.',
      todo: 'Veja o animal. Não registre de novo.',
    ),
    'ERR-IDF-002' => (
      why: 'O número oficial está errado.',
      todo: 'Ele começa com 076 e tem 15 números.',
    ),
    'ERR-ANI-009' => (
      why: 'Esse animal já tem número oficial.',
      todo: 'Confira o brinco no animal.',
    ),
    'ERR-SAN-006' => (
      why: 'Vacina de brucelose é só para fêmea.',
      todo: 'Confira o brinco no animal. $_callSupport',
    ),
    'ERR-FRI-002' => (
      why: 'Animal em quarentena ou carência no dia do abate.',
      todo: 'Separe o animal. $_callSupport',
    ),
    'ERR-AUTH-403' => (
      why: 'Você não tem liberação para registrar isso.',
      todo: 'Peça a quem cuida da fazenda.',
    ),
    'ERR-EVT-DATA' when detail.startsWith('pasto não encontrado') => (
      why: 'Esse pasto não existe nesta fazenda.',
      todo: _callSupport,
    ),
    'ERR-COC-001' => (
      why: 'A nota do cocho não foi aceita.',
      todo: 'Leia o cocho de novo.',
    ),
    'ERR-EVT-DATA' => (
      why: 'Faltou um dado ou ele está errado.',
      todo: 'Registre de novo.',
    ),
    'ERR-PES-001' => (
      why: 'O peso está fora do normal.',
      todo: 'Pese o animal de novo.',
    ),
    'ERR-ANI-001' => (
      why: 'Esse animal já estava cadastrado.',
      todo: 'Não cadastre de novo.',
    ),
    'ERR-ANI-003' => (
      why: 'O nascimento está com data que ainda não chegou.',
      todo: 'Veja a data do celular e registre de novo.',
    ),
    'ERR-ANI-004' => (
      why: 'Faltou dizer se é macho ou fêmea.',
      todo: 'Registre de novo.',
    ),
    'ERR-ANI-005' => (
      why: 'Faltou dizer como o animal chegou.',
      todo: 'Registre de novo.',
    ),
    'ERR-ANI-006' => (
      why: 'Faltou dizer do que morreu.',
      todo: 'Registre de novo.',
    ),
    'ERR-ANI-007' => (
      why: 'Você não tem liberação para registrar morte.',
      todo: 'Peça ao dono ou ao veterinário.',
    ),
    'ERR-SAN-001' => (
      why: 'Só o veterinário pode registrar isso.',
      todo: 'Peça ao veterinário.',
    ),
    'ERR-SAN-003' => (
      why: 'Esse remédio não está liberado na lista.',
      todo: _callSupport,
    ),
    'ERR-AREA-001' => (
      why: 'Esse pasto não existe nesta fazenda.',
      todo: _callSupport,
    ),
    'ERR-IDF-003' => (
      why: 'Faltou o brinco antigo ou o motivo da troca.',
      todo: 'Faça a troca de novo.',
    ),
    'ERR-IDF-004' => (
      why: 'O brinco antigo já não é desse animal.',
      todo: 'Confira o brinco. $_callSupport',
    ),
    'ERR-COR-001' ||
    'ERR-COR-002' ||
    'ERR-COR-003' ||
    'ERR-COR-004' => (why: 'A correção não foi aceita.', todo: _callSupport),
    'ERR-COR-005' => (
      why: 'Só quem pesou, o dono ou o técnico podem corrigir.',
      todo: 'Peça a um deles.',
    ),
    'ERR-DEV-001' => (
      why: 'Este celular não está liberado.',
      todo: _callSupport,
    ),
    'DUPLICATE_LOGICAL' => (
      why: 'Parece que isso já foi registrado.',
      todo: 'Não registre de novo. $_callSupport',
    ),
    'STALE_STATE' => (
      why: 'O animal mudou antes de o registro chegar.',
      todo: _callSupport,
    ),
    'RECEIPT_MISMATCH' => (
      why: 'O que chegou não bate com o que embarcou.',
      todo: _callSupport,
    ),
    'ORDER_VIOLATION' || 'ERR-EVT-HASH' || 'ERR-EVT-SIGNATURE' => (
      why: 'O registro chegou com defeito.',
      todo: _callSupport,
    ),
    _ => (why: 'O sistema não aceitou este registro.', todo: _callSupport),
  };
}
