import { BadRequestException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { keepFarmsApart } from '../admin/farm-reach';

export type PropertyData = {
  name: string; municipality: string; uf: string;
  stateRegistration?: string | null; officialPropertyCode?: string | null;
};

const clean = (value: string | null | undefined) => value?.trim() || null;

/**
 * Único caminho que cria fazenda. Chame dentro da transação. `askedBy` é quem
 * pediu ou cadastrou: segue vendo todas; os demais só veem a nova se marcados.
 */
export async function insertProperty(
  client: PoolClient, organizationId: string, data: PropertyData, askedBy: string,
) {
  await keepFarmsApart(client, organizationId, askedBy);
  const { rows } = await client.query(
    `INSERT INTO core.property
       (id, organization_id, name, municipality, uf, state_registration, official_property_code)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (organization_id, state_registration, uf) DO NOTHING
     RETURNING id, name, municipality, uf`,
    [uuidv7(), organizationId, data.name.trim(), data.municipality.trim(), data.uf,
      clean(data.stateRegistration), clean(data.officialPropertyCode)]);
  if (!rows[0]) {
    throw new BadRequestException({
      code: 'ERR-PRO-001', message: 'já existe propriedade com esta inscrição estadual',
    });
  }
  return rows[0] as { id: string; name: string; municipality: string; uf: string };
}

/** A mudança troca o que identifica a fazenda, ou traz uma parada de volta? */
export function needsApproval(
  current: { active: boolean; uf: string; stateRegistration: string | null; officialPropertyCode: string | null },
  change: { active?: boolean; uf?: string; stateRegistration?: string | null; officialPropertyCode?: string | null },
): boolean {
  if (change.active === true && !current.active) return true;
  return (['uf', 'stateRegistration', 'officialPropertyCode'] as const).some((key) =>
    change[key] !== undefined && clean(change[key]) !== clean(current[key]));
}
