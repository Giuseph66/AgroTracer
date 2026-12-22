import { date, kg, NONE, number } from './format';
import { BREEDS, DEATH_CAUSES, label, PURPOSES, TAG_REASONS } from './labels';

const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';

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
      return text(payload.visualTagNumber) || text(payload.rfidCode) || NONE;
    case 'DEATH':
      return [label(DEATH_CAUSES, text(payload.causeCategory)), text(payload.causeDetail)].filter(Boolean).join(': ');
    case 'QUARANTINE':
    case 'RELEASE':
      return text(payload.reason) || NONE;
    case 'SHIPMENT_DISPATCHED':
      return `${Array.isArray(payload.animalIds) ? payload.animalIds.length : 0} animais para ${label(PURPOSES, text(payload.purpose)).toLowerCase()}`;
    case 'SHIPMENT_RECEIVED':
      return `${Array.isArray(payload.readAnimalIds) ? payload.readAnimalIds.length : 0} animais conferidos`;
    case 'GTA_REGISTERED':
      return `${text(payload.gtaNumber)} ${text(payload.gtaUf)}`;
    default:
      return text(payload.notes) || text(payload.note) || NONE;
  }
}
