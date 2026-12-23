/**
 * Etapas do PNIB (docs/afazeres/2-atencao.md, Plano do MAPA): começa em
 * 01/01/2027; animal de programa sanitário até o fim de 2029; todos até o fim
 * de 2032. O único programa que o sistema conhece é a vacina de brucelose.
 */
export const PNIB_GROUPS = [
  { id: 'program', deadline: '2029-12-31', label: 'Vacinados contra brucelose' },
  { id: 'rest', deadline: '2032-12-31', label: 'Os demais' },
] as const;

export const pnibGroup = (animal: { brucellosisVaccinatedAt: string | null }) =>
  PNIB_GROUPS[animal.brucellosisVaccinatedAt ? 0 : 1];
