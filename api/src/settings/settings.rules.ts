import { BadRequestException } from '@nestjs/common';

import { Settings, TroughGrade } from './settings.service';

type Check = (value: unknown) => unknown;

const wrong = (message: string): never => { throw new BadRequestException(message); };

const whole = (name: string, min: number, max: number): Check => (value) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max
    ? value : wrong(`${name}: use um número inteiro de ${min} a ${max}`);

const oneOf = (name: string, options: unknown[]): Check => (value) =>
  options.includes(value) ? value : wrong(`${name}: escolha uma das opções`);

const halves = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isInteger(value * 2) && value >= min && value <= max;

function troughScale(value: unknown): TroughGrade[] {
  if (!Array.isArray(value) || value.length < 3 || value.length > 7) {
    return wrong('a escala do cocho tem de 3 a 7 notas');
  }
  return value.map((grade, index) => {
    if (!halves(grade?.score, 0, 5)) wrong('cada nota do cocho vai de 0 a 5, de meio em meio');
    if (index > 0 && grade.score <= value[index - 1].score) {
      wrong('as notas do cocho vão da menor para a maior, sem repetir');
    }
    const label = typeof grade.label === 'string' ? grade.label.trim() : '';
    if (!label || label.length > 60) wrong(`dê um nome de até 60 letras para a nota ${String(grade.score).replace('.', ',')}`);
    if (grade.adjustPct !== null && !halves(grade.adjustPct, -50, 20)) {
      wrong('a mudança do trato vai de 50% a menos até 20% a mais');
    }
    return { score: grade.score, label, adjustPct: grade.adjustPct };
  });
}

/** Lista fechada: chave fora daqui é recusada. */
const CHECKS: Record<keyof Settings, Check> = {
  'alerts.documentDays': whole('documento vencendo', 1, 180),
  'alerts.gtaDays': whole('GTA vencendo', 1, 15),
  'alerts.noWeightDays': whole('tempo sem pesagem', 15, 365),
  'alerts.calvingDays': whole('parto previsto', 1, 60),
  'alerts.withdrawalDays': whole('fim da carência', 1, 30),
  'alerts.silentDeviceDays': whole('aparelho sem sinal', 1, 60),
  'alerts.examDays': whole('exame esperando', 1, 90),
  'alerts.weaningMonths': whole('idade do desmame', 3, 12),
  'herd.targetWeightKg': (value) => value === null ? null : whole('peso de venda', 100, 1500)(value),
  'shipment.requireGta': oneOf('GTA na saída', ['WARN', 'BLOCK']),
  'shipment.requireInvoice': oneOf('nota fiscal na saída', ['OFF', 'WARN', 'BLOCK']),
  'shipment.requireLoaded': oneOf('conferência do carregamento', ['WARN', 'BLOCK']),
  'tracking.enabled': oneOf('rastreio', [true, false]),
  'tracking.intervalSeconds': oneOf('intervalo do rastreio', [15, 30, 60, 120]),
  'trough.scale': troughScale,
};

export function checkSettings(input: Record<string, unknown>): Partial<Settings> {
  const entries = Object.entries(input).map(([key, value]) => {
    if (!Object.hasOwn(CHECKS, key)) wrong(`ajuste desconhecido: ${key.slice(0, 60)}`);
    return [key, CHECKS[key as keyof Settings](value)];
  });
  if (entries.length === 0) wrong('nada para mudar');
  return Object.fromEntries(entries);
}
