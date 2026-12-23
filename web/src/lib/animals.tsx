import { Badge } from '../ui/kit';
import { date, inBrucellosisAge, monthsSince } from './format';
import { label, STATUS } from './labels';
import { GROWN_MONTHS } from './weaning';
import type { Animal } from './types';

/** Conta no rebanho: vivo, mesmo que em viagem ou quarentena. */
export const inHerd = (animal: Animal) => ['ACTIVE', 'QUARANTINED', 'IN_TRANSIT'].includes(animal.lifecycleStatus ?? '');

/** Dá para manejar agora: está na fazenda. */
export const onFarm = (animal: Animal) => ['ACTIVE', 'QUARANTINED'].includes(animal.lifecycleStatus ?? '');

export const inWithdrawal = (animal: Animal) => !!animal.withdrawalUntil && new Date(animal.withdrawalUntil) > new Date();

/** Fêmea na fazenda, na idade da vacina contra brucelose e sem dose registrada. Sem nascimento não dá para saber. */
export const calfWithoutBrucellosis = (animal: Animal) => animal.sex === 'F' && onFarm(animal) &&
  !animal.brucellosisVaccinatedAt && !!animal.birthDate && inBrucellosisAge(animal.birthDate);

/**
 * Fases por idade e sexo. É uma convenção do sistema para organizar o rebanho,
 * não uma regra zootécnica ou oficial. `upTo` é a idade máxima em meses completos.
 */
export const PHASES = [
  { id: 'bezerro', upTo: 8, F: 'Bezerra', M: 'Bezerro', group: 'Bezerros e bezerras' },
  { id: 'desmamado', upTo: GROWN_MONTHS, F: 'Desmamada', M: 'Desmamado', group: 'Desmamados e desmamadas' },
  { id: 'jovem', upTo: 36, F: 'Novilha', M: 'Garrote', group: 'Novilhas e garrotes' },
  { id: 'adulto', upTo: Infinity, F: 'Vaca', M: 'Boi', group: 'Vacas e bois' },
] as const;

export function phaseOf(animal: Animal) {
  if (!animal.birthDate) return null;
  const months = monthsSince(animal.birthDate);
  return PHASES.find((item) => months <= item.upTo) ?? null;
}

export const phase = (animal: Animal): string | null => phaseOf(animal)?.[animal.sex] ?? null;

/** Média só de quem tem o dado; ninguém com dado = null, nunca zero. */
export function average(values: Animal['lastWeightKg'][]): number | null {
  const known = values.filter((value) => value !== null && value !== '').map(Number);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
}

/** O que as etiquetas de situação dizem, para a busca achar. */
export function statusWords(animal: Animal): string {
  return [
    animal.quarantined && inHerd(animal) ? 'Em quarentena' : label(STATUS, animal.lifecycleStatus),
    inHerd(animal) && inWithdrawal(animal) ? 'Em carência' : '',
  ].filter(Boolean).join(' ');
}

export function StatusBadges({ animal }: { animal: Animal }) {
  return (
    <span className="row" style={{ gap: 5 }}>
      {animal.quarantined && inHerd(animal)
        ? <Badge tone="warn">Em quarentena</Badge>
        : (
          <Badge tone={animal.lifecycleStatus === 'ACTIVE' ? 'ok' : animal.lifecycleStatus === 'IN_TRANSIT' ? 'info' : 'plain'}>
            {label(STATUS, animal.lifecycleStatus)}
          </Badge>
        )}
      {inHerd(animal) && inWithdrawal(animal) && <Badge tone="warn">Carência até {date(animal.withdrawalUntil)}</Badge>}
    </span>
  );
}
