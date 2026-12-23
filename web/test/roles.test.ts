import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AREAS, type Area, type Grant } from '../src/lib/areas.ts';
import {
  accessOf, asOneRole, changes, changesNothing, cutGrants, splitCut, DEEDS, deedsOf, draftGrants, grantsOf, levelOf, TEMPLATES,
} from '../src/lib/roles.ts';
import type { Role } from '../src/lib/types.ts';

// O que `REACH` da API manda para os papéis usados aqui.
const ready = (code: string, areas: Partial<Record<Area, 'WRITE' | 'READ'>>): Role => ({
  code, name: code, description: null, custom: false, baseRoles: [code], limits: {}, people: 0,
  areas: Object.fromEntries(AREAS.map(({ key }) => [key, areas[key] ?? 'NONE'])) as Role['areas'],
});
const ROLES: Role[] = [
  ready('OPER', { HERD: 'WRITE', HEALTH: 'WRITE', SHIPMENTS: 'WRITE', REGISTRY: 'READ' }),
  ready('PROD', { HERD: 'WRITE', HEALTH: 'WRITE', SHIPMENTS: 'WRITE', REGISTRY: 'WRITE' }),
];
const ALL = new Set<Area>(AREAS.map(({ key }) => key));
const does = (grants: Grant[]) => deedsOf(grants).map((deed) => deed.text);
const plain = (...codes: string[]): Grant[] => codes.map((role) => ({ role, limits: {} }));

test('cada papel faz só o que é dele, mesmo onde a área diz que registra', () => {
  assert.ok(does(plain('OPER')).includes('Pesar') && !does(plain('PROD')).includes('Pesar'));
  assert.ok(does(plain('PROD')).includes('Anotar morte') && !does(plain('OPER')).includes('Anotar morte'));
  assert.ok(does(plain('VETE')).includes('Dar remédio') && !does(plain('PROD')).includes('Dar remédio'));
  assert.equal(deedsOf(plain('OPER')).find((deed) => deed.text === 'Vacinar')!.onPhone, true);
  assert.equal(deedsOf(plain('OPER', 'PROD')).find((deed) => deed.text === 'Vacinar')!.onPhone, false);
  assert.ok(does(plain('ADMO')).every((text) => !['Pesar', 'Vacinar', 'Cadastrar animal'].includes(text)));
});

test('papéis somam: o corte de um não tira o que o outro dá', () => {
  const cut: Grant[] = [{ role: 'OPER', limits: { HERD: 'NONE' } }];
  assert.ok(!does(cut).includes('Pesar'));
  assert.ok(does([...cut, ...plain('PROD')]).includes('Cadastrar animal'));
  const before = accessOf(plain('OPER', 'PROD'), ROLES, ALL);
  const after = accessOf([{ role: 'OPER', limits: { SHIPMENTS: 'NONE' } }, ...plain('PROD')], ROLES, ALL);
  assert.ok(changesNothing(changes(before, after)), 'o produtor continua embarcando');
});

test('tirar aparece em coisas de fazer e em partes que deixam de ser vistas', () => {
  const before = accessOf(plain('OPER'), ROLES, ALL);
  const after = accessOf([{ role: 'OPER', limits: { SHIPMENTS: 'NONE', HERD: 'READ' } }], ROLES, ALL);
  const diff = changes(before, after);
  assert.ok(diff.stopsDoing.includes('Pesar') && diff.stopsDoing.includes('Embarcar o gado'));
  assert.deepEqual(diff.stopsSeeing, ['Embarques e viagens']);
  assert.deepEqual([diff.startsDoing, diff.startsSeeing], [[], []]);
  assert.equal(after.HERD.reach, 'READ');
});

test('só olhar pede uma tela no menu, e o plano vale por cima dos papéis', () => {
  assert.equal(accessOf(plain('OPER'), ROLES, ALL).REGISTRY.reach, 'READ');
  assert.equal(accessOf(plain('OPER'), ROLES, new Set<Area>(['HERD'])).REGISTRY.reach, 'NONE');
  const off = accessOf(plain('PROD'), ROLES, ALL, ['SHIPMENTS']);
  assert.deepEqual([off.SHIPMENTS.reach, off.SHIPMENTS.deeds, off.HERD.reach], ['OFF', [], 'WRITE']);
  assert.equal(levelOf([{ role: 'OPER', limits: { HERD: 'READ' } }, ...plain('PROD')], ROLES, 'HERD'), 'WRITE');
});

test('papéis de uma pessoa só viram um quando isso não dá nada a mais', () => {
  assert.deepEqual(asOneRole(plain('OPER', 'PROD', 'OPER')), { baseRoles: ['OPER', 'PROD'], limits: {} });
  const same: Grant[] = [{ role: 'OPER', limits: { HERD: 'READ' } }, { role: 'PROD', limits: { HERD: 'READ' } }];
  assert.deepEqual(asOneRole(same), { baseRoles: ['OPER', 'PROD'], limits: { HERD: 'READ' } });
  // Juntar aqui devolveria ao operador a escrita que o corte dele tirou.
  assert.equal(asOneRole([{ role: 'OPER', limits: {} }, { role: 'PROD', limits: { HERD: 'READ' } }]), null);
  assert.equal(asOneRole(plain('ADMP', 'ADMO')), null);
  assert.equal(asOneRole([]), null);
});

test('os papéis da pessoa incluem o da fazenda com o corte dele', () => {
  const own: Role = { ...ready('OPER', {}), code: undefined, id: 'abc', custom: true, baseRoles: ['OPER', 'PROD'], limits: { HEALTH: 'NONE' } };
  assert.deepEqual(grantsOf(['abc'], [...ROLES, own]), draftGrants(['OPER', 'PROD'], { HEALTH: 'NONE' }));
  assert.deepEqual(grantsOf(['ADMP'], ROLES), plain('ADMP'), 'papel que a lista não mostra não some');
});

test('cada exemplo pronto faz o que a frase dele promete', () => {
  const of = (name: string) => {
    const item = TEMPLATES.find((template) => template.name === name)!;
    return does(draftGrants(item.baseRoles, item.limits));
  };
  assert.ok(of('Peão da balança').includes('Pesar') && of('Peão da balança').includes('Mandar aviso'));
  assert.ok(of('Vacinador').includes('Vacinar') && of('Vacinador').includes('Anotar exame') && !of('Vacinador').includes('Pesar'));
  const shipping = of('Encarregado do embarque');
  assert.ok(['Embarcar o gado', 'Anotar a GTA', 'Avisar da viagem'].every((text) => shipping.includes(text)) && !shipping.includes('Pesar'));
  assert.deepEqual(of('Escritório que só consulta'), []);
  assert.ok(of('Cuida das pessoas').every((text) => DEEDS.find((deed) => deed.text === text)!.area === 'PEOPLE'));
});

test('nenhuma coisa de fazer repete o nome', () => {
  assert.equal(new Set(DEEDS.map((deed) => deed.text)).size, DEEDS.length);
});

test('quem tem fazendas marcadas não vê na tela o que mexe na conta inteira', () => {
  const owner = [ready('PROD', { HERD: 'WRITE', REGISTRY: 'WRITE', ORGANIZATION: 'WRITE' })];
  const shown = new Set<Area>(['ORGANIZATION', 'REGISTRY']);
  const all = accessOf(plain('PROD'), owner, shown);
  const some = accessOf(plain('PROD'), owner, shown, [], true);
  assert.deepEqual([all.ORGANIZATION.reach, some.ORGANIZATION.reach], ['WRITE', 'READ']);
  assert.ok(all.REGISTRY.deeds.some((deed) => deed.text === 'Cadastrar fazenda'));
  assert.ok(!some.REGISTRY.deeds.some((deed) => deed.text === 'Cadastrar fazenda'));
  assert.ok(some.REGISTRY.deeds.some((deed) => deed.text === 'Cadastrar parceiro'));
});

test('tirar de quem junta cortes diferentes nunca dá nada a mais', () => {
  const roles = [...ROLES, { id: 'so-olha', custom: true, baseRoles: ['PROD'], limits: { HERD: 'READ', HEALTH: 'NONE' } } as unknown as Role];
  const keys = ['OPER', 'so-olha'];
  const before = grantsOf(keys, roles);
  for (const cap of [{ HERD: 'READ' }, { HEALTH: 'NONE', SHIPMENTS: 'READ' }] as const) {
    const split = splitCut(keys, roles, cap)!;
    const after = [...grantsOf(split.kept, roles), ...split.groups.flatMap((group) => draftGrants(group.baseRoles, group.limits))];
    const shown = new Set(AREAS.map((area) => area.key));
    const access = (grants: Grant[]) => accessOf(grants, roles.filter((role) => !role.custom), shown);
    assert.deepEqual(access(after), access(cutGrants(before, cap)));
    const diff = changes(access(before), access(after));
    assert.deepEqual([diff.startsDoing, diff.startsSeeing], [[], []]);
    assert.ok(diff.stopsDoing.length > 0);
  }
  // Nada a tirar, nada muda de papel.
  assert.deepEqual(splitCut(keys, roles, {}), { kept: keys, groups: [] });
  assert.equal(splitCut(['ADMP'], roles, {}), null);
});
