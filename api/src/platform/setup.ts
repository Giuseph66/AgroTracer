/**
 * Implantação de um cliente: o que ainda falta para ele usar de verdade. Sai do
 * que já existe no banco, nunca de marcação à mão, e é só contagem (Doc 7 §6).
 */
export type SetupFacts = {
  type: string;
  properties: number;
  people: number;
  animals: number;
  phones: number;
  weighed: boolean;
  received: boolean;
  slaughtered: boolean;
};

export type SetupStep = { key: string; label: string; done: boolean };

export function setupOf(facts: SetupFacts): SetupStep[] {
  const slaughterhouse = facts.type === 'SLAUGHTERHOUSE';
  const step = (key: string, label: string, done: boolean) => ({ key, label, done });
  return [
    step('farm', 'Fazenda', facts.properties > 0),
    // Quem abre a conta já conta: pessoas é a segunda em diante.
    step('people', 'Pessoas', facts.people > 1),
    ...(slaughterhouse ? [] : [step('herd', 'Rebanho', facts.animals > 0)]),
    step('phone', 'Primeiro celular', facts.phones > 0),
    ...(slaughterhouse ? [
      step('receive', 'Primeiro recebimento', facts.received),
      step('slaughter', 'Primeiro abate', facts.slaughtered),
    ] : [step('weighing', 'Primeira pesagem', facts.weighed)]),
  ];
}
