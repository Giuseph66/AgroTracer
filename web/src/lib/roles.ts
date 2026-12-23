import type { Limits } from './areas';
import type { UiMode } from './types';

/** Os papéis prontos como o produtor pensa neles; a frase de cada um segue o que a API libera. */
export const ROLE_GROUPS: { title: string; roles: Record<string, string> }[] = [
  {
    title: 'Trabalham no campo',
    roles: { OPER: 'Lida com o gado: brinco, peso, pasto e embarque. Vacina só pelo celular.' },
  },
  {
    title: 'Técnicos',
    roles: {
      TECN: 'Faz o manejo, pesa, vacina e registra exame.',
      VETE: 'Vacina, trata, diz a doença, registra exame e quarentena.',
    },
  },
  {
    title: 'Escritório',
    roles: {
      PROD: 'Manda na fazenda: cadastra gado, vacina, monta embarque e baixa relatórios.',
      ADMO: 'Cuida das pessoas e dos celulares e anexa documentos. Só com este papel, não registra nada do gado.',
      ADMP: 'Cuida dos clientes e dá suporte.',
    },
  },
  {
    title: 'De fora',
    roles: {
      TRAN: 'Motorista: vê e avisa só as próprias viagens.',
      FRIG: 'Frigorífico: recebe o gado e registra o abate.',
      CERT: 'Certificadora: olha os registros e baixa relatórios.',
      AUDI: 'Auditor: só olha e baixa relatórios.',
      PUBL: 'Vê só o que é público.',
    },
  },
];

export const roleText = (code: string): string | undefined =>
  ROLE_GROUPS.map((group) => group.roles[code]).find(Boolean);

export type RoleDraft = { name: string; description: string; baseRoles: string[]; limits: Limits };

/** Pontos de partida de um toque. Tudo se ajusta antes de salvar. */
export const TEMPLATES: RoleDraft[] = [
  {
    name: 'Peão da balança',
    description: 'Pesa, cuida do gado no pasto e avisa problema.',
    baseRoles: ['OPER'],
    limits: { HEALTH: 'NONE', REPRODUCTION: 'NONE', TROUGH: 'NONE', SHIPMENTS: 'NONE', DOCUMENTS: 'NONE', REGISTRY: 'NONE', REPORTS: 'NONE' },
  },
  {
    name: 'Vacinador',
    description: 'Acha o animal, vacina e registra exame.',
    baseRoles: ['TECN'],
    limits: {
      HERD: 'READ', REPRODUCTION: 'NONE', TROUGH: 'NONE', SHIPMENTS: 'NONE', SLAUGHTER: 'NONE',
      DOCUMENTS: 'NONE', REGISTRY: 'NONE', REPORTS: 'NONE', PEOPLE: 'NONE',
    },
  },
  {
    name: 'Encarregado do embarque',
    description: 'Monta o embarque, cuida da GTA e dos papéis da viagem.',
    baseRoles: ['OPER'],
    limits: { HERD: 'READ', HEALTH: 'NONE', REPRODUCTION: 'NONE', TROUGH: 'NONE', REPORTS: 'NONE' },
  },
  {
    name: 'Escritório que só consulta',
    description: 'Olha tudo da fazenda e baixa relatórios. Não registra nada.',
    baseRoles: ['PROD'],
    limits: {
      HERD: 'READ', HEALTH: 'READ', REPRODUCTION: 'READ', TROUGH: 'READ', SHIPMENTS: 'READ', SLAUGHTER: 'READ',
      NOTICES: 'READ', DOCUMENTS: 'READ', REGISTRY: 'READ', PEOPLE: 'NONE', ORGANIZATION: 'READ',
    },
  },
  {
    name: 'Cuida das pessoas',
    description: 'Cadastra gente, dá papel e gera o código do celular.',
    baseRoles: ['ADMO'],
    limits: {
      HERD: 'NONE', HEALTH: 'NONE', REPRODUCTION: 'NONE', TROUGH: 'NONE', SHIPMENTS: 'NONE', SLAUGHTER: 'NONE',
      NOTICES: 'NONE', DOCUMENTS: 'NONE', REGISTRY: 'NONE', REPORTS: 'NONE', ORGANIZATION: 'NONE',
    },
  },
];

/** Modos do aplicativo, do mais simples ao mais cheio. */
const UI_MODES: { value: UiMode; label: string; roles?: string[] }[] = [
  { value: 'operator', label: 'Operador: botões maiores e tela mais simples' },
  { value: 'field', label: 'Campo: ações do dia a dia em destaque' },
  { value: 'technical', label: 'Técnico: sanidade em destaque', roles: ['VETE', 'TECN', 'PROD', 'ADMO', 'ADMP'] },
  { value: 'management', label: 'Gestão: avisos e visão da fazenda primeiro', roles: ['ADMO', 'ADMP', 'PROD', 'AUDI', 'CERT'] },
];

/** Os que fazem sentido para os papéis; a mesma regra de `allowedUiProfiles` no aplicativo. */
export const uiModesFor = (roles: string[]) =>
  UI_MODES.filter((mode) => !mode.roles || mode.roles.some((role) => roles.includes(role)));
