import { Badge } from '../ui/kit';
import { date } from './format';
import { label, STATUS } from './labels';
import type { Animal } from './types';

/** Conta no rebanho: vivo, mesmo que em viagem ou quarentena. */
export const inHerd = (animal: Animal) => ['ACTIVE', 'QUARANTINED', 'IN_TRANSIT'].includes(animal.lifecycleStatus ?? '');

/** Dá para manejar agora: está na fazenda. */
export const onFarm = (animal: Animal) => ['ACTIVE', 'QUARANTINED'].includes(animal.lifecycleStatus ?? '');

export const inWithdrawal = (animal: Animal) => !!animal.withdrawalUntil && new Date(animal.withdrawalUntil) > new Date();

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
