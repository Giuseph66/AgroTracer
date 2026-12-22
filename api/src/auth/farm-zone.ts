/**
 * Fuso da fazenda pela UF: "hoje", filtros por dia e horas impressas seguem o
 * relógio de quem está nela. Sem UF vale o de Brasília.
 */
const ZONES: Record<string, string> = {
  AC: 'America/Rio_Branco',
  AM: 'America/Manaus',
  MS: 'America/Campo_Grande',
  MT: 'America/Cuiaba',
  RO: 'America/Porto_Velho',
  RR: 'America/Boa_Vista',
};

export const farmZone = (uf: unknown): string =>
  ZONES[String(uf ?? '').trim().toUpperCase()] ?? 'America/Sao_Paulo';
