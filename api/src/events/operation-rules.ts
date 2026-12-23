import { EventEnvelopeDto, EventType, EventVerdict } from './event.dto';
import { OperationsRepository } from './operations.repository';
import { loadingHolds, MISSING } from '../shipments/folder';
import { Settings } from '../settings/settings.service';

type Failure = Omit<EventVerdict, 'eventId'>;

/** Número oficial do PNIB/SISBOV: 076 (Brasil) e mais 12 algarismos. */
export const OFFICIAL_NUMBER = /^076\d{12}$/;

export const EXAM_TYPES = [
  'BRUCELLOSIS', 'TUBERCULOSIS', 'FMD', 'ANEMIA', 'PARASITE', 'BLOOD', 'OTHER',
];
export const EXAM_RESULTS = ['PENDING', 'NEGATIVE', 'POSITIVE', 'INCONCLUSIVE'];
export const CHECKPOINT_KINDS = ['PASSED', 'STOPPED', 'RESUMED', 'PROBLEM', 'NEAR', 'LOADED'];
// Por que parou ou o que deu errado. Opcional: celular antigo manda sem.
export const CHECKPOINT_REASONS: Record<string, string[]> = {
  STOPPED: ['SLEEP', 'MEAL', 'FUEL', 'CATTLE', 'INSPECTION', 'BREAKDOWN', 'REST', 'OTHER'],
  PROBLEM: ['BREAKDOWN', 'ANIMAL_DOWN', 'ROAD_CLOSED', 'OTHER'],
};
/**
 * Finalidades de embarque. Lista fechada: a trava sanitária do abate (R18)
 * depende da palavra exata, e texto livre passaria por ela.
 */
export const SHIPMENT_PURPOSES = [
  'ABATE', 'VENDA', 'MANEJO', 'ENGORDA', 'REPRODUCAO', 'LEILAO', 'EXPOSICAO',
  'TRANSFERENCIA', 'OTHER',
];
export const NOTICE_KINDS = [
  'SICK', 'FOUND_DEAD', 'MISSING', 'LOST_TAG', 'NO_WATER', 'BROKEN_FENCE', 'OTHER',
];
export const TROUGH_MOMENTS = ['MORNING', 'AFTERNOON', 'NIGHT'];
export const COUNT_RESULTS = ['OK', 'MISSING', 'EXTRA'];
export const PREGNANCY_RESULTS = ['PREGNANT', 'OPEN', 'UNCERTAIN'];
export const HEAT_SIGNS = ['STANDING', 'MOUNTING', 'MUCUS', 'RESTLESS'];
export const SUPPLY_PRODUCTS = ['SALT', 'FEED', 'OTHER'];
export const WEANED_ALREADY = 'este animal já foi desmamado';

/** Perda de processamento tolerada no balanço de massa (R34). */
const MASS_TOLERANCE = 1.02;

const rejected = (code: string, detail: string): Failure => ({ status: 'REJECTED', code, detail });
const conflict = (code: string, detail: string): Failure => ({ status: 'CONFLICT', code, detail });

/** Contagem e ronda: o pasto é desta fazenda, e não há animal. */
async function ownPaddock(e: EventEnvelopeDto, repo: OperationsRepository): Promise<Failure | undefined> {
  if (e.animalId) return rejected('ERR-EVT-DATA', 'o registro é do pasto, sem animal');
  if (!e.propertyId) return rejected('ERR-EVT-DATA', 'o pasto é de uma fazenda');
  return (await repo.paddockOf(uuid(e.payload['paddockId']), e.propertyId))
    ? undefined : rejected('ERR-EVT-DATA', 'pasto não encontrado nesta fazenda');
}

/** Ativo na fazenda; quarentena é situação sanitária e não tira o animal do pasto. */
async function onFarm(e: EventEnvelopeDto, repo: OperationsRepository) {
  return ['ACTIVE', 'QUARANTINED'].includes((await repo.state(e.animalId!))?.lifecycle_status ?? '');
}

/** Regras dos fatos da operação (Doc 22). `undefined` = pode gravar. */
export async function checkOperationRules(
  e: EventEnvelopeDto, repo: OperationsRepository,
): Promise<Failure | undefined> {
  switch (e.eventType) {
    case EventType.CORRECT_REGISTRATION:
      return correctRegistration(e, repo);

    case EventType.LINK_IDENTIFIER: {
      const number = str(e.payload['officialNumber']);
      return number ? officialNumber(e, repo, number) : undefined;
    }

    case EventType.VACCINATION: {
      // PNCEBT: macho não recebe vacina de brucelose, em idade nenhuma.
      const code = str(e.payload['productRef']);
      if (!code || (await repo.productTarget(code)) !== 'BRUCELLOSIS') return undefined;
      const animal = await repo.animal(e.animalId!, e.organizationId);
      return animal?.sex === 'M'
        ? rejected('ERR-SAN-006', 'vacina de brucelose é só para fêmea') : undefined;
    }

    // É aviso de quem viu, não diagnóstico nem baixa: não muda o animal.
    case EventType.FIELD_NOTICE: {
      if (!NOTICE_KINDS.includes(str(e.payload['kind']) ?? '')) {
        return rejected('ERR-EVT-DATA', 'informe o que você viu');
      }
      if ((str(e.payload['note'])?.length ?? 0) > 300) {
        return rejected('ERR-EVT-DATA', 'a observação vai até 300 letras');
      }
      if (!e.propertyId) return rejected('ERR-EVT-DATA', 'o aviso é de uma fazenda');
      const paddock = e.payload['paddockId'];
      return paddock === undefined || await repo.paddockOf(uuid(paddock), e.propertyId)
        ? undefined : rejected('ERR-EVT-DATA', 'pasto não encontrado nesta fazenda');
    }

    // Contagem, ronda e chuva são do pasto ou da fazenda, nunca de um animal.
    case EventType.PADDOCK_COUNT: {
      const [counted, expected, result] = [e.payload['counted'], e.payload['expected'], e.payload['result']];
      const heads = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100_000;
      if (!heads(counted) || (expected !== undefined && !heads(expected))) {
        return rejected('ERR-EVT-DATA', 'informe quantos animais foram contados');
      }
      if (!COUNT_RESULTS.includes(str(result) ?? '')) {
        return rejected('ERR-EVT-DATA', 'diga se bateu, faltou ou sobrou');
      }
      if (expected !== undefined) {
        const [seen, known] = [counted as number, expected as number];
        if (result !== (seen === known ? 'OK' : seen < known ? 'MISSING' : 'EXTRA')) {
          return rejected('ERR-EVT-DATA', 'o resultado não bate com a contagem');
        }
      }
      return ownPaddock(e, repo);
    }

    case EventType.PADDOCK_ROUND: {
      if (!['water', 'trough', 'fence'].every((key) => ['GOOD', 'BAD'].includes(str(e.payload[key]) ?? ''))) {
        return rejected('ERR-EVT-DATA', 'diga como estão a água, o cocho e a cerca');
      }
      return ownPaddock(e, repo);
    }

    case EventType.RAIN_READING: {
      const mm = e.payload['mm'];
      if (e.animalId) return rejected('ERR-EVT-DATA', 'a chuva é da fazenda, sem animal');
      if (typeof mm !== 'number' || !Number.isInteger(mm) || mm < 0 || mm > 500) {
        return rejected('ERR-EVT-DATA', 'a chuva vai de 0 a 500 milímetros, sem vírgula');
      }
      return e.propertyId ? undefined : rejected('ERR-EVT-DATA', 'a chuva é de uma fazenda');
    }

    // Só o que se viu: cobertura registrada depois não mexe no cio.
    case EventType.HEAT_OBSERVED: {
      const sign = e.payload['sign'];
      if (sign !== undefined && !HEAT_SIGNS.includes(str(sign) ?? '')) {
        return rejected('ERR-EVT-DATA', 'sinal de cio desconhecido');
      }
      const animal = await repo.animal(e.animalId!, e.organizationId);
      if (animal?.sex !== 'F') return rejected('ERR-REP-001', 'cio se anota na fêmea');
      return (await onFarm(e, repo))
        ? undefined : conflict('ERR-REP-002', 'cio só de fêmea que está na fazenda');
    }

    // Só a data. Pasto novo e peso vão nos registros que já existem para isso.
    case EventType.WEANING: {
      if (!(await onFarm(e, repo))) return conflict('ERR-MOV-001', 'animal em trânsito não se desmama');
      return (await repo.weaned(e.animalId!)) ? conflict('ERR-MAN-002', WEANED_ALREADY) : undefined;
    }

    // O que foi posto no cocho, não a nota de como ele estava (TROUGH_READING).
    case EventType.SUPPLY_PLACED: {
      const sacks = e.payload['sacks'];
      if (!SUPPLY_PRODUCTS.includes(str(e.payload['product']) ?? '')) {
        return rejected('ERR-EVT-DATA', 'diga se é sal, ração ou outro');
      }
      if (typeof sacks !== 'number' || !Number.isInteger(sacks) || sacks < 1 || sacks > 500) {
        return rejected('ERR-EVT-DATA', 'informe quantos sacos, de 1 a 500');
      }
      return ownPaddock(e, repo);
    }

    // Nota do cocho: do curral, não de um animal. O que ela queria dizer vai junto.
    case EventType.TROUGH_READING: {
      if (e.animalId) return rejected('ERR-EVT-DATA', 'a leitura é do cocho, sem animal');
      const [score, adjust, offered] = [e.payload['score'], e.payload['adjustPct'], e.payload['offeredKg']];
      if (typeof score !== 'number' || score < 0 || score > 5 || !Number.isInteger(score * 2)) {
        return rejected('ERR-COC-001', 'a nota do cocho vai de meio em meio');
      }
      const meaning = str(e.payload['meaning'])?.trim();
      if (!meaning || meaning.length > 120) return rejected('ERR-COC-001', 'falta dizer o que a nota significa');
      if (!TROUGH_MOMENTS.includes(str(e.payload['moment']) ?? '')) {
        return rejected('ERR-COC-001', 'informe se a leitura foi de manhã, à tarde ou à noite');
      }
      if (adjust !== undefined && (typeof adjust !== 'number' || adjust < -100 || adjust > 100)) {
        return rejected('ERR-COC-001', 'mudança do trato fora da faixa');
      }
      if (offered !== undefined && (typeof offered !== 'number' || offered < 0 || offered > 1_000_000)) {
        return rejected('ERR-COC-001', 'quantidade de trato fora da faixa');
      }
      if ((str(e.payload['note'])?.length ?? 0) > 300) {
        return rejected('ERR-EVT-DATA', 'a observação vai até 300 letras');
      }
      const paddock = uuid(e.payload['paddockId']);
      return e.propertyId && paddock && await repo.paddockOf(paddock, e.propertyId)
        ? undefined : rejected('ERR-EVT-DATA', 'pasto não encontrado nesta fazenda');
    }

    case EventType.OFFSPRING_LINK: {
      const damId = uuid(e.payload['damId']);
      const dam = damId ? await repo.animal(damId, e.organizationId) : undefined;
      if (!dam || damId === e.animalId) {
        return conflict('SUBJECT_UNKNOWN', 'mãe não encontrada nesta organização');
      }
      return dam.sex === 'F' ? undefined : rejected('ERR-REP-001', 'a mãe precisa ser fêmea');
    }

    case EventType.BREEDING:
    case EventType.INSEMINATION:
    case EventType.PREGNANCY_CHECK:
    case EventType.CALVING:
      return reproduction(e, repo);

    case EventType.EXAM: {
      const type = str(e.payload['examType']);
      const result = str(e.payload['result']);
      if (!type || !EXAM_TYPES.includes(type) || !result || !EXAM_RESULTS.includes(result)) {
        return rejected('ERR-EVT-DATA', 'exame exige tipo e resultado do catálogo');
      }
      const origin = e.payload['resultOf'];
      if (origin !== undefined) {
        const id = uuid(origin);
        if (!id || !(await repo.pendingExam(id, e.animalId!, type))) {
          return conflict('ERR-SAN-005', 'coleta não encontrada ou já com resultado');
        }
        if (result === 'PENDING') return rejected('ERR-EVT-DATA', 'informe o resultado do exame');
      }
      return document(e, repo);
    }

    case EventType.TREATMENT:
      return document(e, repo);

    case EventType.DIAGNOSIS:
      return conditionOf(e)
        ? document(e, repo)
        : rejected('ERR-EVT-DATA', 'diagnóstico exige a doença ou condição');

    case EventType.QUARANTINE:
    case EventType.RELEASE: {
      const state = await repo.state(e.animalId!);
      const start = e.eventType === EventType.QUARANTINE;
      if (!!state?.quarantined === start) {
        return conflict('ERR-SAN-004', start
          ? 'o animal já está em quarentena'
          : 'o animal não está em quarentena');
      }
      return undefined;
    }

    case EventType.DIET_CHANGE:
      return str(e.payload['diet'])?.trim()
        ? undefined : rejected('ERR-EVT-DATA', 'informe a dieta');

    case EventType.BODY_SCORE: {
      const score = num(e.payload['score']);
      return score !== undefined && score >= 1 && score <= 5 && Number.isInteger(score * 2)
        ? undefined
        : rejected('ERR-MAN-001', 'escore corporal vai de 1 a 5, de meio em meio');
    }

    case EventType.SHIPMENT_CANCELLED: {
      const shipment = await repo.shipment(shipmentOf(e));
      if (!shipment || shipment.origin_property_id !== e.propertyId) {
        return conflict('SUBJECT_UNKNOWN', 'embarque não saiu desta propriedade');
      }
      if (shipment.status !== 'DISPATCHED') {
        return conflict('ERR-MOV-003', shipment.status === 'DRAFT'
          ? 'o embarque ainda não saiu: descarte a pasta'
          : 'embarque já encerrado não pode ser cancelado');
      }
      return str(e.payload['reason'])?.trim()
        ? undefined : rejected('ERR-EVT-DATA', 'informe o motivo do cancelamento');
    }

    case EventType.SHIPMENT_CHECKPOINT: {
      // O aviso é da viagem: com animal, entraria na ficha dele.
      if (e.animalId) return rejected('ERR-EVT-DATA', 'o aviso é da viagem, sem animal');
      const shipment = await repo.shipment(shipmentOf(e));
      const loadingUp = e.payload['kind'] === 'LOADED';
      // Antes de sair só existe para a origem, e o único aviso é o do carregamento.
      const here = !!shipment && (shipment.departed
        ? [shipment.origin_property_id, shipment.destination_property_id].includes(e.propertyId ?? '') &&
            await repo.worksInField(e.actorId, e.organizationId, e.occurredAt) ||
          await repo.drives(shipmentOf(e), e.actorId, e.organizationId)
        : shipment.origin_property_id === e.propertyId &&
          await repo.worksInField(e.actorId, e.organizationId, e.occurredAt));
      if (!shipment || !here) {
        return conflict('SUBJECT_UNKNOWN', 'embarque não é desta propriedade');
      }
      if (shipment.status === 'DRAFT' && !loadingUp) {
        return conflict('ERR-MOV-003', 'o embarque ainda não saiu');
      }
      if (shipment.status !== 'DISPATCHED' && shipment.status !== 'DRAFT') {
        return conflict('ERR-MOV-003', 'a viagem já terminou');
      }
      if (!CHECKPOINT_KINDS.includes(str(e.payload['kind']) ?? '') ||
          !str(e.payload['place'])?.trim()) {
        return rejected('ERR-EVT-DATA', 'informe o que aconteceu e onde');
      }
      const reason = e.payload['reason'];
      if (reason !== undefined &&
          !CHECKPOINT_REASONS[str(e.payload['kind'])!]?.includes(str(reason) ?? '')) {
        return rejected('ERR-EVT-DATA', 'esse motivo não vale para este aviso');
      }
      if (loadingUp) {
        const [loaded, expected] = [num(e.payload['loadedCount']), num(e.payload['expectedCount'])];
        if (shipment.origin_property_id !== e.propertyId ||
            !(await repo.worksInField(e.actorId, e.organizationId, e.occurredAt))) {
          return conflict('SUBJECT_UNKNOWN', 'só quem carrega na origem confere o caminhão');
        }
        if (![loaded, expected].every((n) => Number.isInteger(n) && n! >= 0) || loaded! > expected!) {
          return rejected('ERR-EVT-DATA', 'informe quantos subiram e quantos eram');
        }
        if (e.payload['animalIds'] !== undefined) {
          const up = [...new Set(strings(e.payload['animalIds']))];
          if (!Array.isArray(e.payload['animalIds']) || up.length !== e.payload['animalIds'].length || up.length !== loaded) {
            return rejected('ERR-EVT-DATA', 'a lista de quem subiu não bate com a contagem');
          }
          if (!(await repo.allInShipment(shipmentOf(e), up))) {
            return conflict('ERR-MOV-010', 'um dos animais não está mais neste embarque: atualize a lista e confira de novo');
          }
        }
      }
      const [lat, lon] = [e.payload['lat'], e.payload['lon']];
      return (lat === undefined && lon === undefined) || (within(lat, 90) && within(lon, 180))
        ? undefined : rejected('ERR-EVT-DATA', 'localização inválida');
    }

    case EventType.GTA_REGISTERED: {
      // Número, UF e origem do embarque já foram conferidos no serviço.
      const shipment = await repo.shipment(shipmentOf(e));
      if (shipment?.status === 'CANCELLED') {
        return conflict('ERR-MOV-003', 'embarque cancelado não recebe GTA');
      }
      return (await gtaInUse(e, repo)) ?? gtaDates(e) ?? document(e, repo);
    }

    case EventType.DOCUMENT_ATTACHED: {
      const id = uuid(e.payload['documentId']);
      const found = id ? await repo.document(id, e.organizationId) : undefined;
      // O hash entra no evento e é ancorado: precisa ser o do arquivo guardado.
      if (!found || found.sha256 !== e.payload['sha256']) {
        return conflict('ERR-DOC-001', 'documento não encontrado ou com conteúdo diferente');
      }
      const type = str(e.payload['subjectType']);
      const subject = uuid(e.payload['subjectId']);
      const known = subject && (
        type === 'ANIMAL' ? subject === e.animalId
          : type === 'SHIPMENT' ? await repo.shipmentVisible(subject, e.organizationId)
          : type === 'PROPERTY' ? await repo.propertyOwned(subject, e.organizationId)
          : false);
      return known ? undefined : conflict('SUBJECT_UNKNOWN', 'não achei a que anexar o documento');
    }

    case EventType.SLAUGHTER: {
      const allowed = await slaughterPlace(e, repo);
      if (allowed) return allowed;
      const state = await repo.state(e.animalId!);
      // R18: quarentena e carência valem no dia do abate, não no do registro.
      if (state?.quarantined ||
          (state?.withdrawal_until && state.withdrawal_until > new Date(e.occurredAt))) {
        return conflict('ERR-FRI-002', 'animal em quarentena ou carência na data do abate');
      }
      return document(e, repo);
    }

    case EventType.CARCASS_CREATED: {
      const state = await repo.state(e.animalId!);
      if (state?.lifecycle_status !== 'SLAUGHTERED') {
        return conflict('ERR-FRI-001', 'registre o abate antes da carcaça');
      }
      if (await repo.carcassOf(e.animalId!)) {
        return conflict('ERR-FRI-003', 'este animal já tem carcaça registrada');
      }
      const weight = num(e.payload['carcassWeightKg']);
      if (!weight || weight <= 0 || weight > 900) {
        return rejected('ERR-EVT-DATA', 'peso da carcaça ausente ou fora da faixa');
      }
      // Condenação é opcional; anotada, precisa do peso e do motivo (Doc 5 §4.9).
      const condemned = e.payload['condemnedKg'];
      const reason = e.payload['condemnationReason'];
      if (condemned === undefined && reason === undefined) return undefined;
      return num(condemned) !== undefined && (condemned as number) > 0 && (condemned as number) <= 900 &&
        typeof reason === 'string' && reason.trim().length >= 3 && reason.length <= 120
        ? undefined : rejected('ERR-EVT-DATA', 'condenação precisa do peso e do motivo');
    }

    case EventType.CUT_LOT_CREATED:
      return cutLot(e, repo);

    default:
      return undefined;
  }
}

/** Destino, frota e guia de um embarque novo; os animais são vistos no serviço. */
export async function checkDispatch(
  e: EventEnvelopeDto, repo: OperationsRepository,
): Promise<Failure | undefined> {
  const property = e.payload['destinationPropertyId'];
  const partner = e.payload['destinationPartnerId'];
  if (!property === !partner) {
    return rejected('ERR-MOV-007', 'escolha um destino: uma fazenda do sistema ou um parceiro');
  }
  if (property && !(uuid(property) && await repo.propertyActive(uuid(property)!))) {
    return rejected('ERR-MOV-007', 'fazenda de destino inválida');
  }
  for (const [field, table] of [
    ['destinationPartnerId', 'partner'], ['carrierPartnerId', 'partner'],
    ['vehicleId', 'vehicle'], ['driverId', 'driver'],
  ] as const) {
    const value = e.payload[field];
    if (value === undefined || value === null) continue;
    const id = uuid(value);
    if (!id || !(await repo.registryActive(table, id, e.organizationId))) {
      return rejected('ERR-MOV-008', `${field} não está no cadastro desta organização`);
    }
  }
  if (!str(e.payload['gtaNumber'])) return undefined;
  if (!/^[A-Z]{2}$/.test(str(e.payload['gtaUf']) ?? '')) {
    return rejected('ERR-MOV-004', 'GTA exige número e UF com duas letras');
  }
  return (await gtaInUse(e, repo)) ?? gtaDates(e) ?? document(e, repo);
}

/**
 * Exigências que a organização ligou para a saída. Só valem para pasta em
 * preparo: embarque registrado direto do curral, sem internet, já aconteceu.
 */
export async function checkFolder(
  e: EventEnvelopeDto, id: string, animalIds: string[], repo: OperationsRepository, settings: Settings,
): Promise<Failure | undefined> {
  const folder = await repo.folder(id, [...new Set(animalIds)], e.occurredAt);
  const missing = [
    settings['shipment.requireGta'] === 'BLOCK' && !folder.gta && !str(e.payload['gtaNumber']) && MISSING.GTA,
    settings['shipment.requireInvoice'] === 'BLOCK' && !folder.invoice && MISSING.INVOICE,
    settings['shipment.requireLoaded'] === 'BLOCK' && !loadingHolds(folder.loading) && MISSING.LOADED,
  ].filter(Boolean);
  return missing.length
    ? conflict('ERR-MOV-009', `Antes de sair, falta ${missing.join(', ')}.`) : undefined;
}

async function correctRegistration(e: EventEnvelopeDto, repo: OperationsRepository) {
  const fields = e.payload['correctedFields'];
  if (!fields || typeof fields !== 'object' || !str(e.payload['reason'])?.trim()) {
    return rejected('ERR-COR-004', 'diga o que muda e o motivo da correção');
  }
  const next = fields as Record<string, unknown>;
  const known = ['sex', 'breedCode', 'birthDate', 'officialAnimalId'];
  const keys = Object.keys(next);
  if (!keys.length || keys.some((key) => !known.includes(key) || !str(next[key]))) {
    return rejected('ERR-EVT-DATA', 'campo desconhecido ou vazio na correção');
  }
  const animal = await repo.animal(e.animalId!, e.organizationId);
  if (next['sex'] !== undefined) {
    if (next['sex'] !== 'M' && next['sex'] !== 'F') return rejected('ERR-ANI-004', 'sexo deve ser M ou F');
    if (next['sex'] !== animal?.sex && await repo.hasReproduction(e.animalId!)) {
      return conflict('ERR-ANI-008', 'animal com cria ou registro de reprodução não muda de sexo');
    }
  }
  const birth = str(next['birthDate']);
  if (birth) {
    const at = Date.parse(birth);
    if (!isDay(birth) || birth < '1970-01-01' || at > Date.now()) {
      return rejected('ERR-ANI-003', 'data de nascimento inválida ou futura');
    }
  }
  const official = str(next['officialAnimalId']);
  return official ? officialNumber(e, repo, official) : undefined;
}

async function officialNumber(
  e: EventEnvelopeDto, repo: OperationsRepository, official: string,
): Promise<Failure | undefined> {
  if (!OFFICIAL_NUMBER.test(official)) return rejected('ERR-IDF-002', officialHint);
  // R5: número oficial que já existe não se edita.
  if ((await repo.animal(e.animalId!, e.organizationId))?.official_animal_id) {
    return conflict('ERR-ANI-009', 'o animal já tem número oficial');
  }
  return await repo.officialTaken(official)
    ? conflict('IDENTIFIER_TAKEN', `número oficial ${official} já pertence a outro animal`)
    : undefined;
}

export const officialHint = 'o número oficial começa com 076 e tem 15 algarismos';

async function reproduction(e: EventEnvelopeDto, repo: OperationsRepository) {
  const animal = await repo.animal(e.animalId!, e.organizationId);
  if (animal?.sex !== 'F') return rejected('ERR-REP-001', 'reprodução é registrada na fêmea');
  if (e.eventType === EventType.BREEDING) {
    const bullId = e.payload['sireAnimalId'];
    if (bullId !== undefined) {
      const id = uuid(bullId);
      const bull = id ? await repo.animal(id, e.organizationId) : undefined;
      return bull?.sex === 'M' ? undefined : rejected('ERR-REP-001', 'o touro precisa ser um macho cadastrado');
    }
    return str(e.payload['sireRef'])?.trim() ? undefined : rejected('ERR-EVT-DATA', 'informe o touro');
  }
  if (e.eventType === EventType.INSEMINATION) {
    return str(e.payload['semenRef'])?.trim() ? undefined : rejected('ERR-EVT-DATA', 'informe o sêmen usado');
  }
  if (e.eventType === EventType.PREGNANCY_CHECK) {
    if (!PREGNANCY_RESULTS.includes(str(e.payload['result']) ?? '')) {
      return rejected('ERR-EVT-DATA', 'informe se a fêmea está prenhe');
    }
    const due = e.payload['expectedCalving'];
    return due === undefined || isDay(due) ? undefined : rejected('ERR-EVT-DATA', 'previsão de parto inválida');
  }
  return undefined;
}

/** Quem abate: a planta onde o animal está, ou o dono, sobre gado que já saiu para um parceiro. */
async function slaughterPlace(e: EventEnvelopeDto, repo: OperationsRepository) {
  const state = await repo.state(e.animalId!);
  if (await repo.leftToPartner(e.animalId!, e.organizationId)) return undefined;
  const plant = await repo.actorHasRole(e.actorId, e.organizationId, 'FRIG', e.occurredAt, 'SLAUGHTER');
  if (!plant) return rejected('ERR-AUTH-403', 'na fazenda, o abate só se informa de gado já entregue a um parceiro');
  return state?.lifecycle_status !== 'IN_TRANSIT' && state?.current_property_id === e.propertyId
    ? undefined : conflict('ERR-FRI-001', 'animal não foi recebido nesta planta');
}

async function cutLot(e: EventEnvelopeDto, repo: OperationsRepository) {
  const carcassIds = [...new Set(strings(e.payload['carcassIds']))];
  const weight = num(e.payload['outputWeightKg']);
  const packed = e.payload['packagingDate'];
  const expiry = e.payload['expiryDate'];
  if (!carcassIds.length || !str(e.payload['cutName'])?.trim() || !weight || weight <= 0 || !isDay(packed) ||
      (expiry !== undefined && (!isDay(expiry) || expiry < packed))) {
    return rejected('ERR-EVT-DATA', 'lote de corte exige carcaças, corte, peso e data de embalagem');
  }
  if (!carcassIds.every((id) => uuid(id)) ||
      (await repo.carcassesOwned(carcassIds, e.organizationId)) !== carcassIds.length) {
    return conflict('ERR-POS-002', 'carcaça não encontrada nesta planta');
  }
  const balance = await repo.massBalance(carcassIds);
  return balance.output + weight > balance.input * MASS_TOLERANCE
    ? conflict('ERR-POS-001', 'os cortes pesam mais do que as carcaças de origem')
    : undefined;
}

async function gtaInUse(e: EventEnvelopeDto, repo: OperationsRepository) {
  const number = str(e.payload['gtaNumber'])!;
  const uf = str(e.payload['gtaUf']) ?? '';
  const owner = await repo.gtaOwner(uf, str(e.payload['gtaSeries']) ?? '', number);
  return owner && owner !== shipmentOf(e)
    ? conflict('ERR-GTA-001', `GTA ${number} ${uf} já está em outro embarque`) : undefined;
}

function gtaDates(e: EventEnvelopeDto): Failure | undefined {
  const [issued, until, count] = [e.payload['issuedOn'], e.payload['validUntil'], e.payload['animalCount']];
  const fine = (issued === undefined || isDay(issued)) && (until === undefined || isDay(until)) &&
    (!isDay(issued) || !isDay(until) || until >= issued) &&
    (count === undefined || (typeof count === 'number' && Number.isInteger(count) && count > 0));
  return fine ? undefined : rejected('ERR-EVT-DATA', 'datas ou quantidade da GTA inválidas');
}

/** Documento citado por um fato precisa ser da organização. */
async function document(e: EventEnvelopeDto, repo: OperationsRepository) {
  if (e.payload['documentId'] === undefined) return undefined;
  const id = uuid(e.payload['documentId']);
  return id && await repo.document(id, e.organizationId)
    ? undefined : conflict('ERR-DOC-001', 'documento não encontrado');
}

/** `diagnosis` é o nome antigo do campo, ainda aceito. */
export const conditionOf = (e: EventEnvelopeDto) =>
  (str(e.payload['condition']) ?? str(e.payload['diagnosis']))?.trim() || undefined;

export const shipmentOf = (e: EventEnvelopeDto) => str(e.payload['shipmentId']) ?? e.subjectId;

export function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}
export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}
export function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string') : [];
}
export function uuid(v: unknown): string | undefined {
  return typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v) ? v : undefined;
}
function isDay(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
}
function within(v: unknown, limit: number): boolean {
  return typeof v === 'number' && Math.abs(v) <= limit;
}
