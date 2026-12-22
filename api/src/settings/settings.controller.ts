import { Body, Controller, Get, Inject, Patch, Req } from '@nestjs/common';
import { IsObject } from 'class-validator';
import { isDeepStrictEqual } from 'node:util';
import { Pool } from 'pg';

import { rolesIn } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { refuseSupport, requireAllFarms, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { checkSettings } from './settings.rules';
import { DEFAULT_SETTINGS, Settings, SettingsService } from './settings.service';

type Scoped = { user: AuthPrincipal };

const EDITORS = ['PROD', 'ADMO'];

class SettingsDto {
  @IsObject({ message: 'informe os ajustes' })
  values: Record<string, unknown>;
}

@Controller('settings')
export class SettingsController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
  ) {}

  /** Todos leem: o celular de quem mede o cocho ou dirige segue as mesmas regras. */
  @Get()
  async read(@Req() { user }: Scoped) {
    return { data: this.answer(await this.settings.get(user.organizationId), user) };
  }

  @Patch()
  async update(@Body() body: SettingsDto, @Req() { user }: Scoped) {
    requireRole(user, EDITORS);
    refuseSupport(user, 'mudar os ajustes da organização');
    requireAllFarms(user);
    const wanted = checkSettings(body.values);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Uma gravação por vez em cada organização: o "antes" da auditoria não mente.
      await client.query('SELECT 1 FROM core.organization WHERE id = $1 FOR UPDATE', [user.organizationId]);
      const before = await this.settings.get(user.organizationId, client);
      const changed = (Object.keys(wanted) as (keyof Settings)[])
        .filter((key) => !isDeepStrictEqual(before[key], wanted[key]));
      for (const key of changed) {
        await client.query(
          `INSERT INTO core.organization_setting (organization_id, key, value, updated_by)
           VALUES ($1, $2, $3::jsonb, $4)
           ON CONFLICT (organization_id, key) DO UPDATE
             SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [user.organizationId, key, JSON.stringify(wanted[key]), user.actorId]);
      }
      if (changed.length > 0) {
        await audit(client, user, 'SETTINGS_UPDATED', 'SETTINGS', user.organizationId, {
          changed,
          before: Object.fromEntries(changed.map((key) => [key, before[key]])),
          after: Object.fromEntries(changed.map((key) => [key, wanted[key]])),
        });
      }
      await client.query('COMMIT');
      return { data: this.answer({ ...before, ...wanted }, user) };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private answer(values: Settings, user: AuthPrincipal) {
    // A leitura é livre; mudar segue a área de organização do papel.
    const roles = rolesIn(user.grants, 'ORGANIZATION', 'WRITE');
    const canEdit = EDITORS.some((role) => roles.includes(role)) &&
      !user.support && !user.propertyIds && user.organizationType !== 'FOUNDATION';
    return { values, canEdit, defaults: DEFAULT_SETTINGS };
  }
}
