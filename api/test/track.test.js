const { test } = require('node:test');
const assert = require('node:assert/strict');

const { plausible, segments, walkedKm } = require('../dist/tracking/track.js');
const { journey } = require('../dist/tracking/journey.js');

/** Coordenadas inventadas, longe de qualquer lugar de verdade. */
const START = Date.parse('2026-03-01T12:00:00Z');
const fix = (minute, lat, lon) => ({
  lat, lon, recordedAt: new Date(START + minute * 60_000), receivedAt: new Date(START + minute * 60_000), speedKmh: null,
});
/** `count` pontos, um por minuto, andando ~1 km cada. */
const road = (from, count, lat, lon) => Array.from({ length: count }, (_, i) => fix(from + i, lat, lon + i * 0.0095));

test('trecho novo e coerente vence, mesmo com o antigo bem maior', () => {
  const old = road(0, 180, -10, -50);
  const now = road(181, 3, -20, -40);
  const good = plausible([...old, ...now]);
  assert.equal(good.at(-1).lat, -20);
  assert.equal(segments([...old, ...now]).length, 2);
  // O salto entre os dois não entra na distância.
  assert.ok(walkedKm(segments([...old, ...now])) < 200);
});

test('ponto errado sozinho some; o começo errado também', () => {
  const clean = road(0, 10, -10, -50);
  const glitch = [...clean.slice(0, 5), fix(4.5, -20, -40), ...clean.slice(5)];
  assert.equal(plausible(glitch).length, 10);
  assert.equal(plausible([fix(-1, -20, -40), ...clean]).length, 10);
});

test('três pontos errados e volta para onde estava: era o GPS', () => {
  const before = road(0, 20, -10, -50);
  const wrong = road(20, 3, -20, -40);
  const after = road(23, 10, -10, -49.8);
  const runs = segments([...before, ...wrong, ...after]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].length, 30);
});

test('parada medida ganha o motivo dito; salto vira linha tracejada', () => {
  const going = road(0, 10, -10, -50);
  const parked = [13, 16.5, 20, 23.5, 27].map((m) => fix(m, -10, going.at(-1).lon));
  const on = road(30, 10, -10, going.at(-1).lon + 0.0095);
  const far = road(45, 3, -20, -40);
  const story = journey(segments([...going, ...parked, ...on, ...far]), [{
    id: 'a', kind: 'STOPPED', reason: 'SLEEP', place: 'No posto', note: null,
    occurredAt: new Date(START + 15 * 60_000), lat: null, lon: null, loadedCount: null, expectedCount: null, byDriver: true,
  }], {
    originName: 'Fazenda', originSpot: null, destinationName: null, destinationSpot: null,
    dispatchedAt: new Date(START), receivedAt: null, cancelledAt: null,
  }, START + 48 * 60_000);
  const stops = story.items.filter((item) => item.kind === 'STOPPED');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].source, 'SAID');
  assert.equal(stops[0].reason, 'SLEEP');
  assert.ok(stops[0].minutes >= 17);
  assert.equal(story.items.filter((item) => item.kind === 'RESUMED').length, 1);
  assert.deepEqual(story.lines.map((line) => line.dashed), [false, true, false]);
  assert.ok(story.walkedKm < 30);
});

const facts = {
  originName: 'A', originSpot: null, destinationName: 'B', destinationSpot: null,
  dispatchedAt: new Date(START), receivedAt: null, cancelledAt: null,
};
const note = (minute, kind) => ({ kind, at: new Date(START + minute * 60_000) });
const stay = (from, to) => [fix(from, -10, -50), fix(to, -10, -50)];

test('sumir e voltar ao mesmo lugar é buraco, não parada', () => {
  const told = journey([[...stay(0, 3), ...stay(90, 93)]], [], facts, START + 94 * 60_000);
  assert.ok(told.items.some((item) => item.kind === 'NO_SIGNAL'));
  assert.ok(!told.items.some((item) => item.kind === 'STOPPED'));
  assert.ok(told.lines.some((line) => line.dashed));
});

test('ligado e sem GPS não é buraco nem parada medida', () => {
  const alive = Array.from({ length: 23 }, (_, i) => note(4 + i * 4, 'ALIVE'));
  const now = START + 95 * 60_000;
  const told = journey([stay(0, 3)], [], facts, now, alive);
  assert.equal(told.live, true);
  assert.equal(told.noGpsSince.getTime(), START + 3 * 60_000);
  const back = journey([[...stay(0, 3), ...stay(93, 94)]], [], facts, now, alive);
  assert.ok(back.items.some((item) => item.kind === 'NO_GPS'));
  assert.ok(!back.items.some((item) => item.kind === 'NO_SIGNAL'));
  assert.ok(!back.lines.some((line) => line.dashed));
});

test('o que ficou sem internet e chegou depois preenche o caminho', () => {
  const told = journey([road(0, 120, -10, -50)], [], facts, START + 200 * 60_000,
    [note(10, 'NET_OFF'), note(110, 'NET_ON')]);
  assert.ok(!told.lines.some((line) => line.dashed));
  assert.equal(told.trouble, null);
  assert.ok(told.items.some((item) => item.kind === 'NET_OFF' && item.source === 'PHONE'));
});

test('localização desligada vale até ligar ou chegar posição; posição falsa sai marcada', () => {
  const at = (notes, fixes = stay(0, 3)) => journey([fixes], [], facts, START + 60 * 60_000, notes).trouble?.kind ?? null;
  assert.equal(at([note(5, 'LOCATION_OFF')]), 'LOCATION_OFF');
  assert.equal(at([note(5, 'LOCATION_OFF'), note(8, 'LOCATION_ON')]), null);
  assert.equal(at([note(5, 'LOGOUT')], [...stay(0, 3), fix(20, -10, -50)]), null);
  assert.equal(at([note(5, 'APP_CLOSED'), note(9, 'ALIVE')]), null);
  assert.equal(at([note(5, 'LOCATION_OFF'), note(9, 'ALIVE')]), 'LOCATION_OFF');
  const told = journey([road(0, 30, -10, -50)], [], facts, START + 31 * 60_000, [note(10, 'MOCK_ON'), note(20, 'MOCK_OFF')]);
  assert.equal(told.lines.filter((line) => line.fake).length, 1);
});
