import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AREAS, isFullAdmin, rolesIn, seesPage, type Grant } from '../src/lib/areas.ts';
import { TEMPLATES } from '../src/lib/roles.ts';

const herd = { roles: ['OPER', 'PROD'], area: 'HERD' as const };

test('corte esconde a página e tira só o registro quando é "só vê"', () => {
  const cut = (level: 'NONE' | 'READ'): Grant[] => [{ role: 'OPER', limits: { HERD: level } }];
  assert.equal(seesPage([{ role: 'OPER', limits: {} }], herd), true);
  assert.equal(seesPage(cut('NONE'), herd), false);
  assert.equal(seesPage(cut('READ'), herd), true);
  assert.equal(seesPage(cut('READ'), { ...herd, level: 'WRITE' }), false);
  assert.equal(seesPage([{ role: 'TRAN', limits: {} }], herd), false);
});

test('quem tem dois papéis fica com a união', () => {
  const grants: Grant[] = [{ role: 'OPER', limits: { HERD: 'NONE' } }, { role: 'PROD', limits: { HERD: 'READ' } }];
  assert.deepEqual(rolesIn(grants, 'HERD', 'READ'), ['PROD']);
  assert.deepEqual(rolesIn(grants, 'HERD', 'WRITE'), []);
  assert.deepEqual(rolesIn(grants, 'HEALTH', 'WRITE'), ['OPER', 'PROD']);
});

test('página de várias partes abre com qualquer uma delas', () => {
  const page = { roles: ['OPER'], area: ['HERD' as const, 'HEALTH' as const] };
  assert.equal(seesPage([{ role: 'OPER', limits: { HERD: 'NONE' } }], page), true);
  assert.equal(seesPage([{ role: 'OPER', limits: { HERD: 'NONE', HEALTH: 'NONE' } }], page), false);
});

test('administração com corte não é administração completa', () => {
  assert.equal(isFullAdmin([{ role: 'ADMO', limits: {} }]), true);
  assert.equal(isFullAdmin([{ role: 'ADMO', limits: { HERD: 'NONE' } }]), false);
  assert.equal(isFullAdmin([{ role: 'PROD', limits: {} }]), false);
});

test('modelos só citam partes que existem', () => {
  const keys = AREAS.map(({ key }) => key);
  for (const { name, limits } of TEMPLATES) {
    for (const area of Object.keys(limits)) assert.ok(keys.includes(area as never), `${name}: ${area}`);
  }
});

test('o operador de curral tem o menu curto; quem acumula papel vê tudo', () => {
  const page = (path: string) => ({ path, roles: ['OPER', 'PROD'], area: 'HERD' as const });
  const only = [{ role: 'OPER', limits: {} }];
  assert.equal(seesPage(only, page('/rebanho')), true);
  assert.equal(seesPage(only, page('/documentos')), false);
  assert.equal(seesPage([...only, { role: 'PROD', limits: {} }], page('/documentos')), true);
});
