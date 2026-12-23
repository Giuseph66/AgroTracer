import { date, kg, NONE, number, plural } from './format.ts';
import { BREEDS, CHECKPOINTS, DEATH_CAUSES, DOCUMENT_CLASSES, EXAM_RESULTS, EXAM_TYPES, label, NOTICE_KINDS, PREGNANCY_RESULTS, PURPOSES, reasonText, TAG_REASONS, HEAT_SIGNS, SUPPLY_PRODUCTS } from './labels.ts';

const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';

const heads = (ids: unknown) => { const n = Array.isArray(ids) ? ids.length : 0; return n === 1 ? '1 animal' : `${n} animais`; };

/** Conferência do carregamento: quantos subiram no caminhão. Vazio se o aviso não contou. */
export function loadedCount(point: { loadedCount?: unknown; expectedCount?: unknown }): string {
  return typeof point.loadedCount === 'number' && typeof point.expectedCount === 'number'
    ? `${number(point.loadedCount)} de ${number(point.expectedCount)} ${point.expectedCount === 1 ? 'animal' : 'animais'}`
    : '';
}

type Names = { paddock?: (id: string) => string | undefined; product?: (code: string) => string | undefined };

/** Uma linha em português sobre o que o evento registrou. */
export function describe(type: string, payload: Record<string, unknown> | null | undefined, names: Names = {}): string {
  if (!payload) return NONE;
  switch (type) {
    case 'WEIGHING':
      return kg(payload.weightKg as number, Number(payload.weightKg) % 1 ? 1 : 0);
    case 'CORRECTED': {
      const fields = payload.correctedFields as Record<string, unknown> | undefined;
      const reason = text(payload.reason);
      return `Certo é ${number(fields?.weightKg as number, 1)} kg${reason && ` (${reason})`}`;
    }
    case 'VACCINATION':
    case 'TREATMENT': {
      const code = text(payload.productRef);
      const dose = text(payload.dosage);
      return [names.product?.(code) ?? code, dose && `dose ${dose}`].filter(Boolean).join(', ') || NONE;
    }
    case 'PADDOCK_CHANGE':
      return `Foi para ${names.paddock?.(text(payload.paddockId)) ?? 'outro pasto'}`;
    case 'LOT_CHANGE':
      return `Lote ${text(payload.toLot) || text(payload.lot)}`;
    case 'REGISTER_ANIMAL':
      return [
        payload.sex === 'F' ? 'Fêmea' : 'Macho',
        text(payload.breedCode) && label(BREEDS, text(payload.breedCode)),
        text(payload.birthDate) && `nascimento ${date(text(payload.birthDate))}`,
      ].filter(Boolean).join(', ');
    case 'REIDENTIFICATION': {
      const next = payload.newIdentifier as Record<string, unknown> | undefined;
      return `Novo ${text(next?.visualTagNumber) || text(next?.rfidCode) || NONE}: ${label(TAG_REASONS, text(payload.reason)).toLowerCase()}`;
    }
    case 'LINK_IDENTIFIER':
      return [
        text(payload.visualTagNumber) || text(payload.rfidCode) || text(payload.secondaryRfidCode),
        text(payload.officialNumber) && `Número oficial ${text(payload.officialNumber)}`,
      ].filter(Boolean).join(', ') || NONE;
    case 'DEATH':
      return [label(DEATH_CAUSES, text(payload.causeCategory)), text(payload.causeDetail)].filter(Boolean).join(': ');
    case 'QUARANTINE':
    case 'RELEASE':
      return text(payload.reason) || NONE;
    case 'SHIPMENT_DISPATCHED':
      return `${heads(payload.animalIds)} para ${label(PURPOSES, text(payload.purpose)).toLowerCase()}`;
    case 'SHIPMENT_RECEIVED':
      return `${heads(payload.readAnimalIds)} na conferência`;
    case 'GTA_REGISTERED':
      return `${text(payload.gtaNumber)} ${text(payload.gtaUf)}`;
    case 'SHIPMENT_CANCELLED':
      return text(payload.reason) || NONE;
    case 'SHIPMENT_CHECKPOINT':
      return [
        [label(CHECKPOINTS, text(payload.kind)), text(payload.place)].filter(Boolean).join(': '),
        reasonText(payload.kind, payload.reason),
        loadedCount(payload),
        text(payload.note),
      ].filter(Boolean).join(', ');
    case 'FIELD_NOTICE': {
      const paddock = text(payload.paddockId);
      const what = [label(NOTICE_KINDS, text(payload.kind)), paddock && (names.paddock?.(paddock) ?? 'outro pasto')]
        .filter(Boolean).join(', ');
      return [what, text(payload.note)].filter(Boolean).join(': ');
    }
    case 'TROUGH_READING': {
      const paddock = text(payload.paddockId);
      return [
        paddock && (names.paddock?.(paddock) ?? 'outro pasto'),
        `nota ${number(payload.score as number, 1)}`, text(payload.meaning).toLowerCase(),
      ].filter(Boolean).join(', ');
    }
    case 'PADDOCK_COUNT':
    case 'PADDOCK_ROUND': {
      const paddock = text(payload.paddockId);
      const name = paddock && (names.paddock?.(paddock) ?? 'outro pasto');
      if (type === 'PADDOCK_COUNT') {
        const result = { OK: 'bateu', MISSING: 'faltou', EXTRA: 'sobrou' }[text(payload.result)];
        return [name, `${number(payload.counted as number)} contados`, result].filter(Boolean).join(', ');
      }
      const bad = [['water', 'água'], ['trough', 'cocho'], ['fence', 'cerca']]
        .filter(([key]) => payload[key] === 'BAD').map(([, word]) => word);
      return [name, bad.length ? `ruim: ${bad.join(', ')}` : 'tudo bom'].filter(Boolean).join(', ');
    }
    case 'HEAT_OBSERVED':
      return payload.sign ? label(HEAT_SIGNS, text(payload.sign)) : NONE;
    case 'SUPPLY_PLACED': {
      const paddock = text(payload.paddockId);
      return [
        paddock && (names.paddock?.(paddock) ?? 'outro pasto'),
        label(SUPPLY_PRODUCTS, text(payload.product)).toLowerCase(),
        plural(payload.sacks as number, 'saco', 'sacos'),
      ].filter(Boolean).join(', ');
    }
    case 'RAIN_READING':
      return `${number(payload.mm as number)} mm`;
    case 'DOCUMENT_ATTACHED':
      return label(DOCUMENT_CLASSES, text(payload.documentClass));
    case 'EXAM':
      return `${label(EXAM_TYPES, text(payload.examType))}: ${label(EXAM_RESULTS, text(payload.result)).toLowerCase()}`;
    case 'DIAGNOSIS':
      return text(payload.condition) || text(payload.diagnosis) || NONE;
    case 'DIET_CHANGE':
      return text(payload.diet) || NONE;
    case 'BODY_SCORE':
      return `Escore ${number(payload.score as number, 1)}`;
    case 'PREGNANCY_CHECK':
      return [
        label(PREGNANCY_RESULTS, text(payload.result)),
        text(payload.expectedCalving) && `parto previsto ${date(text(payload.expectedCalving))}`,
      ].filter(Boolean).join(', ');
    case 'INSEMINATION':
      return `Sêmen ${text(payload.semenRef) || NONE}`;
    case 'BREEDING':
      return text(payload.sireRef) ? `Touro ${text(payload.sireRef)}` : 'Touro da fazenda';
    case 'CORRECT_REGISTRATION':
      return text(payload.reason) || NONE;
    case 'CARCASS_CREATED':
      return kg(payload.carcassWeightKg as number, 1);
    case 'CUT_LOT_CREATED':
      return `${text(payload.cutName)}, ${kg(payload.outputWeightKg as number, 1)}`;
    default:
      return text(payload.notes) || text(payload.note) || NONE;
  }
}
