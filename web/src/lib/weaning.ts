/** Quem já passou da idade e não tem desmame anotado. */
import { completedMonths, today } from './format.ts';
import type { Animal } from './types.ts';

/** Fim da fase de desmamado do rebanho: daí em diante é animal criado, e não se cobra mais. */
export const GROWN_MONTHS = 24;

/** Ainda sem desmame anotado e novo o bastante para ser bezerro; sem data, a pessoa decide. */
export const mayWean = (animal: Animal, day: string = today()) => !animal.weanedAt &&
  (!animal.birthDate || completedMonths(animal.birthDate, day) < GROWN_MONTHS);

/** Nascido aqui ou com mãe ligada: animal comprado já chegou separado. */
const calfHere = (animal: Animal) => !animal.weanedAt &&
  (!!animal.damId || animal.birthType === 'BORN_ON_PROPERTY') &&
  ['ACTIVE', 'QUARANTINED'].includes(animal.lifecycleStatus ?? '');

export function toWean(animals: Animal[], months: number, day: string = today()) {
  const calves = animals.filter(calfHere);
  const age = (animal: Animal) => completedMonths(animal.birthDate!, day);
  return {
    due: calves.filter((animal) => animal.birthDate && age(animal) >= months && age(animal) < GROWN_MONTHS)
      .sort((a, b) => a.birthDate!.localeCompare(b.birthDate!)),
    // Sem data de nascimento não dá para saber se passou da idade.
    undated: calves.filter((animal) => !animal.birthDate).length,
  };
}
