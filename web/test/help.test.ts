import assert from 'node:assert/strict';
import { test } from 'node:test';

import { QUESTIONS, TOPICS, whoCan } from '../src/help/content.ts';
import { buildIndex, oneOff, stem, SURE } from '../src/help/search.ts';
import { STEP_STOPS, TOURS } from '../src/help/tours.ts';

const of = (audience: 'farm' | 'driver' | 'platform') =>
  buildIndex(QUESTIONS.filter((item) => (item.audience ?? ['farm']).includes(audience)));
const farm = of('farm');

/** Do jeito que se fala e se escreve no celular: sem acento, letra trocada, palavra do campo. */
const SAID: [string, string][] = [
  ['meu boi perdeu o brinco', 'brinco-caiu'],
  ['nao consigo entra', 'nao-consigo-entrar'],
  ['caminhao ta onde', 'caminhao-onde'],
  ['perdi meu celular', 'celular-perdi'],
  ['roubaram o telefone', 'celular-perdi'],
  ['esqueci minha senha', 'senha-esqueci'],
  ['quero trocar a senha', 'senha-trocar'],
  ['vacinei o animal errado', 'vacina-errada'],
  ['faltou um boi no caminhao', 'embarque-a-menos'],
  ['ta sem internet', 'sem-internet'],
  ['cadastrar funcionario', 'pessoa-criar'],
  ['codigo do motorista', 'motorista-codigo'],
  ['o que e carencia', 'carencia'],
  ['oq é blockchain', 'blockchain'],
  ['porque recusou meu registro', 'registro-recusado'],
  ['como imprime', 'relatorio-imprimir'],
  ['a vaca morreu', 'animal-morreu'],
  ['sumiu uma vaca', 'animal-sumiu'],
  ['bezerro nasceu ontem', 'parto'],
  ['imprimi os papel do motorista', 'embarque-imprimir'],
  ['mudei o gado de pasto', 'pasto-mudar-gado'],
  ['cerca caiu', 'aviso-mandar'],
  ['falta agua no pasto', 'aviso-mandar'],
  ['vasina', 'vacina-registrar'],
  ['peso errado', 'peso-errado'],
  ['pesei errado', 'peso-errado'],
  ['importar excel', 'planilha-trazer'],
  ['peao foi embora', 'pessoa-saiu'],
  ['mandei o funcionario embora', 'pessoa-saiu'],
  ['letra pequena', 'ajustes-letra'],
  ['nao enxergo', 'ajustes-letra'],
  ['nota fiscal', 'nota-fiscal'],
  ['gta vencida', 'gta-anotar'],
  ['vendi 10 boi', 'animal-vendido'],
  ['gmd', 'ganho-por-dia'],
  ['sisbov', 'numero-oficial'],
  ['apagar registro', 'registro-apagar'],
  ['nao aparece o que eu anotei no celular', 'celular-nao-envia'],
  ['cocho lambido', 'cocho-notas'],
  ['quanto dar de racao amanha', 'cocho-trato'],
  ['ler o cocho', 'cocho-anotar'],
  ['criar papel', 'papel-proprio'],
  ['permisao do operador', 'papeis-quais'],
  ['backup', 'copia-dados'],
  ['duas fazendas', 'fazenda-trocar'],
  ['vaca prenha', 'toque'],
  ['inseminar', 'cobertura'],
  ['bloquear aparelho', 'celular-perdi'],
  ['cheguei com o gado', 'embarque-chegou'],
  ['dossie', 'dossie'],
  ['brnico', 'brinco-caiu'],
  ['embarqe', 'embarque-montar'],
  ['cadastra boi', 'animal-cadastrar'],
  ['como tira o aviso', 'aviso-resolver'],
  ['comprador novo', 'parceiro-cadastrar'],
  ['desenhar piquete', 'pasto-desenhar'],
  ['quarentena', 'quarentena'],
  ['proxima vacina', 'calendario-criar'],
  ['tem carencia pode embarcar?', 'carencia-embarque'],
  ['trocar de telefone', 'celular-trocar'],
  ['quem mexeu', 'quem-mexeu'],
  ['cancelar viagem', 'embarque-cancelar'],
  ['chip no brinco', 'chip-ligar'],
  ['sair do sistema', 'sair'],
  ['caminhao quebrou', 'viagem-problema'],
  ['permissão', 'papeis-quais'],
  ['quantos bois eu tenho', 'indicadores'],
  ['posso matar o boi', 'carencia'],
  ['dividir pasto', 'pasto-desenhar'],
  ['vaca pariu', 'parto'],
  ['como arrumo o painel', 'painel-arrumar'],
  ['desligar aviso do sino', 'sino-desligar'],
  ['guardar o xml da nota', 'nota-xml'],
  ['nao deixar sair sem gta', 'embarque-exigir'],
  ['desligar rastreio', 'embarque-exigir'],
  ['imprimir a pasta', 'embarque-imprimir'],
  ['mudar os dados da empresa', 'organizacao-dados'],
  ['o que é precisa de voce', 'painel-atencao'],
  ['precisa de gta', 'gta-anotar'],
  ['o que precisa para embarcar', 'embarque-montar'],
  ['precisa de internet', 'sem-internet'],
];

test('acha a dúvida com a frase de quem perguntou', () => {
  const wrong = SAID.flatMap(([said, expected]) => {
    const [first] = farm(said);
    return first?.question.id === expected && first.score >= SURE ? [] : [`${said}: ${first?.question.id} (${first?.score.toFixed(2)}), esperava ${expected}`];
  });
  assert.deepEqual(wrong, []);
});

test('assunto que não é daqui não ganha resposta', () => {
  for (const said of ['qual a capital da frança', 'receita de bolo de fuba', 'quem ganhou o jogo do flamengo', 'asdfgh qwerty', 'preço da arroba', 'silo', 'mudar foto', 'mudar minha foto', 'trocar foto do perfil', 'como mudar o logo']) {
    const [first] = farm(said);
    assert.ok(!first || first.score < SURE, `${said}: ${first?.question.id} ${first?.score}`);
  }
  assert.deepEqual(farm(''), []);
  assert.deepEqual(farm('como que eu faço'), [], 'só palavra vazia não é pergunta');
});

test('acento, maiúscula e plural não mudam o resultado', () => {
  const id = (said: string) => farm(said)[0]?.question.id;
  assert.equal(id('CARÊNCIA'), id('carencia'));
  assert.equal(id('Caminhões'), id('caminhao'));
  assert.equal(stem('cadastrei'), stem('cadastrar'));
  assert.equal(stem('cheguei'), stem('chegar'));
});

test('uma letra errada passa, duas não', () => {
  for (const [a, b] of [['vacina', 'vasina'], ['brinco', 'brnico'], ['embarque', 'embarqe'], ['senha', 'senhaa'], ['a', 'a']] as const) assert.ok(oneOff(a, b), `${a} ${b}`);
  for (const [a, b] of [['vacina', 'fazenda'], ['brinco', 'barco'], ['pasto', 'peso']] as const) assert.ok(!oneOff(a, b), `${a} ${b}`);
});

test('a tela em que a pessoa está desempata, mas não atropela', () => {
  const near = farm('como registro', (question) => question.go === '/exames');
  assert.equal(near[0]?.question.go, '/exames');
  assert.equal(farm('meu boi perdeu o brinco', (question) => question.go === '/exames')[0]?.question.id, 'brinco-caiu');
});

test('motorista e plataforma têm as dúvidas deles', () => {
  assert.equal(of('driver')('cade minha viagem')[0]?.question.id, 'motorista-sem-viagem');
  assert.equal(of('driver')('o guarda pediu a guia')[0]?.question.id, 'motorista-guia');
  assert.equal(of('platform')('dono do cliente esqueceu a senha')[0]?.question.id, 'cliente-senha');
  assert.ok(!of('driver')('vacina').some((item) => item.question.id === 'vacina-registrar'));
});

test('o conteúdo fecha: ids únicos, ligações que existem, texto curto e sem travessão', () => {
  const ids = QUESTIONS.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length >= 60);
  for (const item of QUESTIONS) {
    assert.ok(TOPICS.some((topic) => topic.id === item.topic), item.id);
    for (const other of item.related ?? []) assert.ok(ids.includes(other) && other !== item.id, `${item.id} liga a ${other}`);
    for (const text of [item.ask, item.answer, ...item.steps ?? []]) {
      assert.ok(!text.includes('\u2014'), `${item.id}: travessão`);
      assert.ok(text.length <= 260, `${item.id}: comprido (${text.length})`);
    }
    // Quem não pode fazer precisa ouvir quem pode.
    if (item.need) assert.ok(item.need.roles.length > 0, item.id);
    if (item.show) assert.ok(item.go || item.id === 'fazenda-trocar', `${item.id}: mostra sem ter para onde ir`);
  }
  for (const topic of TOPICS) assert.ok(QUESTIONS.some((item) => item.topic === topic.id), topic.id);
});

test('passeios: um por tela, com alvo em toda parada', () => {
  assert.equal(new Set(TOURS.map((tour) => tour.path)).size, TOURS.length);
  for (const stop of [...TOURS.flatMap((tour) => tour.stops), ...Object.values(STEP_STOPS).flat()]) {
    assert.ok(stop.on.length > 0 && stop.title && stop.text.length <= 170, stop.title);
  }
  for (const tour of TOURS) assert.ok(tour.stops.length <= 4, tour.id);
  // Endereço que redireciona encerra o passeio na chegada.
  assert.ok(!TOURS.some((tour) => tour.path === '/organizacao'));
  assert.ok(!QUESTIONS.some((item) => item.go === '/organizacao'));
});

test('diz quem pode', () => {
  assert.equal(whoCan(['VETE']), 'o veterinário');
  assert.equal(whoCan(['PROD', 'TECN', 'VETE']), 'o produtor, o técnico ou o veterinário');
});
