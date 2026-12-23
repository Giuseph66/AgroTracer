/** Partes do sistema que um papel próprio limita; espelha api/src/auth/access.ts. */
export type Area = 'HERD' | 'HEALTH' | 'REPRODUCTION' | 'TROUGH' | 'SHIPMENTS' | 'SLAUGHTER'
  | 'NOTICES' | 'DOCUMENTS' | 'REGISTRY' | 'REPORTS' | 'PEOPLE' | 'ORGANIZATION';
export type Level = 'NONE' | 'READ' | 'WRITE';
export type Limits = Partial<Record<Area, Level>>;
/** Um papel pronto que a pessoa tem e o que ele perde. */
export type Grant = { role: string; limits: Limits };

export const AREAS: { key: Area; label: string; covers: string }[] = [
  { key: 'HERD', label: 'Animais e pastos', covers: 'Cadastro, brinco, peso, lote, pasto e morte' },
  { key: 'HEALTH', label: 'Vacinas e remédios', covers: 'Vacina, remédio, exame, quarentena e calendário' },
  { key: 'REPRODUCTION', label: 'Reprodução', covers: 'Cobertura, toque e parto' },
  { key: 'TROUGH', label: 'Cocho', covers: 'Leitura de cocho e trato' },
  { key: 'SHIPMENTS', label: 'Embarques e viagens', covers: 'Embarque, viagem, GTA, caminhão e motorista' },
  { key: 'SLAUGHTER', label: 'Abate', covers: 'Abate, carcaça e cortes' },
  { key: 'NOTICES', label: 'Avisos do campo', covers: 'Cerca quebrada, falta de água, tarefas e pendências' },
  { key: 'DOCUMENTS', label: 'Documentos', covers: 'Arquivos, fotos, notas e laudos' },
  { key: 'REGISTRY', label: 'Fazendas e parceiros', covers: 'Propriedades e com quem se negocia' },
  { key: 'REPORTS', label: 'Relatórios', covers: 'Relatórios, indicadores e provas' },
  { key: 'PEOPLE', label: 'Pessoas e celulares', covers: 'Pessoas, papéis e aparelhos' },
  { key: 'ORGANIZATION', label: 'Dados da fazenda', covers: 'Dados da empresa, regras e quem mexeu' },
];

const RANK: Record<Level, number> = { NONE: 0, READ: 1, WRITE: 2 };
export const atLeast = (level: Level, wanted: Level) => RANK[level] >= RANK[wanted];
export const lower = (a: Level, b: Level): Level => (RANK[a] <= RANK[b] ? a : b);

/** Papéis que valem na área: quem tem dois fica com a união. */
export const rolesIn = (grants: Grant[], area: Area, level: Level): string[] => [...new Set(
  grants.filter(({ limits }) => atLeast(limits[area] ?? 'WRITE', level)).map(({ role }) => role),
)];

export const isAdmin = (codes: string[]) => codes.includes('ADMO') || codes.includes('ADMP');
/** Administração sem nenhum corte alcança todas as fazendas e mexe em outro administrador. */
export const isFullAdmin = (grants: Grant[]) =>
  grants.some(({ role, limits }) => isAdmin([role]) && Object.keys(limits).length === 0);

/** No site o operador vê o curral e a estrada; o resto do trabalho dele é no aplicativo. */
const OPERATOR_PAGES = ['/', '/notificacoes', '/rebanho', '/pastos', '/ronda', '/lotes', '/cocho', '/embarques', '/viagens', '/avisos', '/tarefas', '/registros'];
/** Só operador: quem acumula outro papel da fazenda vê o menu inteiro. */
export const isOnlyOperator = (grants: Grant[]) => grants.some(({ role }) => role === 'OPER') &&
  grants.every(({ role }) => ['OPER', 'TRAN', 'PUBL'].includes(role));

/** A página aparece para quem tem um dos papéis dela sem corte na área. */
export function seesPage(
  grants: Grant[], page: { path?: string; roles: string[]; area: Area | Area[]; level?: Level },
): boolean {
  if (page.path && isOnlyOperator(grants) && !OPERATOR_PAGES.includes(page.path)) return false;
  return [page.area].flat().some((area) =>
    rolesIn(grants, area, page.level ?? 'READ').some((role) => page.roles.includes(role)));
}
