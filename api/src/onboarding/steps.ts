import { Area } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { Resource, stateOf } from '../plans/plan';

/** Contagens lidas de uma vez no banco; ver `onboarding.controller.ts`. */
export type Facts = {
  organization: boolean;
  farms: number;
  farmPlaced: boolean;
  paddocks: number;
  people: number;
  phones: number;
  animals: number;
  chips: number;
  weighings: number;
  protocols: number;
  products: number;
  vehicles: number;
  drivers: number;
  shipments: number;
  troughReadings: number;
  settings: number;
  received: number;
  slaughters: number;
  cutLots: number;
  myPhone: boolean;
  myDevice: boolean;
  myTwoStep: boolean;
  myWeighings: number;
  myNotices: number;
  myTroughReadings: number;
  myHealth: number;
  myExams: number;
  myCheckpoints: number;
  myPositions: boolean;
  clients: number;
  clientsAtWork: number;
  team: number;
  tours: string[];
};

export type Step = {
  key: string;
  title: string;
  /** Para que serve, em uma frase. */
  why: string;
  to: string;
  done: boolean;
  optional: boolean;
  count?: number;
};

type Draft = Omit<Step, 'optional'> & {
  optional?: boolean;
  /** Papéis que podem fazer; quem não pode não recebe o passo. */
  roles?: string[];
};

/** Área de cada tela: papel próprio que tira a área tira o passo junto. */
const AREA: Record<string, Area> = {
  '/ajustes/organizacao': 'ORGANIZATION', '/ajustes': 'ORGANIZATION', '/propriedades': 'REGISTRY',
  '/pastos': 'HERD', '/rebanho': 'HERD', '/pessoas': 'PEOPLE', '/calendario': 'HEALTH',
  '/sanidade': 'HEALTH', '/exames': 'HEALTH', '/frota': 'SHIPMENTS', '/embarques': 'SHIPMENTS',
  '/viagens': 'SHIPMENTS', '/cocho': 'TROUGH', '/avisos': 'NOTICES', '/abate': 'SLAUGHTER',
  '/provas': 'REPORTS', '/relatorios': 'REPORTS',
};

/** Passo de algo que o plano não deixa fazer não aparece. */
const PATH_RESOURCE: Record<string, Resource> = {
  '/pastos': 'PADDOCKS', '/embarques': 'SHIPMENTS', '/viagens': 'SHIPMENTS', '/frota': 'FLEET',
  '/calendario': 'HEALTH', '/sanidade': 'HEALTH', '/exames': 'HEALTH', '/cocho': 'TROUGH',
  '/abate': 'SLAUGHTER', '/relatorios': 'REPORTS',
};

const inPlan = (user: AuthPrincipal, { key, to }: Draft) => {
  const resource = key === 'chips' ? 'CHIP' : PATH_RESOURCE[to];
  return !resource || stateOf(user.plan, resource) === 'USE';
};

const FIELD = ['OPER', 'PROD', 'TECN'];
const HERD = [...FIELD, 'VETE'];

const owner = (user: AuthPrincipal, f: Facts): Draft[] => [
  {
    key: 'organization', to: '/ajustes/organizacao', done: f.organization, roles: ['ADMO'],
    title: 'Preencher os dados da organização',
    why: 'Nome, cidade e telefone identificam a sua conta e saem nos papéis.',
  },
  {
    key: 'farm', to: '/propriedades', done: f.farmPlaced, count: f.farms,
    title: 'Dizer onde fica a fazenda',
    why: 'Com o ponto da sede, o mapa das viagens mostra de onde o gado sai.',
  },
  {
    key: 'paddocks', to: '/pastos', done: f.paddocks > 0, count: f.paddocks, roles: FIELD,
    title: 'Desenhar os pastos no mapa',
    why: 'Assim você sabe em que pasto está cada animal e quantos cabem nele.',
  },
  {
    key: 'people', to: '/pessoas', done: f.people > 1, count: f.people, roles: ['ADMO'],
    title: 'Cadastrar quem trabalha com você',
    why: 'Cada registro sai com o nome de quem fez, e cada um vê só o que precisa.',
  },
  {
    key: 'phone', to: '/pessoas', done: f.phones > 0, count: f.phones, roles: ['ADMO'],
    title: 'Ligar o primeiro celular',
    why: 'O celular anota no curral mesmo sem internet e envia depois.',
  },
  {
    key: 'animals', to: '/rebanho', done: f.animals > 0, count: f.animals, roles: FIELD,
    title: 'Cadastrar os animais',
    why: 'Tudo começa pelo animal. Dá para cadastrar um por um ou trazer uma planilha.',
  },
  {
    key: 'chips', to: '/rebanho', done: f.chips > 0, count: f.chips, optional: true, roles: FIELD,
    title: 'Ligar o chip do brinco ao animal',
    why: 'Com o chip, o leitor acha o animal sem ninguém digitar o número.',
  },
  {
    // Pesar é do operador e do técnico (Doc 7 §3): o dono acompanha.
    key: 'weighing', to: '/rebanho', done: f.weighings > 0, count: f.weighings,
    title: 'Fazer a primeira pesagem',
    why: ['OPER', 'TECN'].some((role) => user.roles.includes(role))
      ? 'Com duas pesagens em dias diferentes, o sistema mostra o ganho por dia.'
      : 'É do peso que sai o ganho por dia. Quem pesa é o operador ou o técnico.',
  },
  {
    key: 'calendar', to: '/calendario', done: f.protocols > 0, count: f.protocols, roles: ['PROD', 'TECN', 'VETE'],
    title: 'Montar o calendário de vacinas',
    why: 'O sistema avisa quem está atrasado e o que vence nos próximos dias.',
  },
  {
    key: 'fleet', to: '/frota', done: f.vehicles > 0 && f.drivers > 0, count: f.vehicles + f.drivers,
    title: 'Cadastrar o caminhão e o motorista',
    why: 'Na hora de embarcar é só escolher, e o sistema avisa se a CNH vencer.',
  },
  {
    key: 'shipment', to: '/embarques', done: f.shipments > 0, count: f.shipments, roles: FIELD,
    title: 'Fazer o primeiro embarque',
    why: 'Animais, guia, nota e caminhão ficam juntos, do curral até a chegada.',
  },
  {
    key: 'trough', to: '/cocho', done: f.troughReadings > 0, count: f.troughReadings, optional: true, roles: HERD,
    title: 'Anotar a primeira leitura de cocho',
    why: 'Para quem trata no cocho: a sobra de hoje ajuda a acertar o trato de amanhã.',
  },
  {
    // O padrão pode servir sem mudança; por isso não segura a lista.
    key: 'settings', to: '/ajustes', done: f.settings > 0, optional: true,
    title: 'Rever os ajustes da fazenda',
    why: 'Escolha com quantos dias o sistema avisa e o que o embarque exige.',
  },
];

const field = (f: Facts): Draft[] => [
  {
    key: 'my-device', to: '/perfil', done: f.myDevice, roles: HERD,
    title: 'Entrar no aplicativo do celular',
    why: 'É ele que funciona no curral sem internet. O código vem de quem administra.',
  },
  {
    key: 'my-weighing', to: '/rebanho', done: f.myWeighings > 0, count: f.myWeighings, roles: ['OPER', 'TECN'],
    title: 'Registrar o seu primeiro peso',
    why: 'Com duas pesagens em dias diferentes, o sistema mostra o ganho por dia.',
  },
  {
    key: 'calendar', to: '/calendario', done: f.protocols > 0, count: f.protocols, roles: ['TECN', 'VETE'],
    title: 'Montar o calendário de vacinas',
    why: 'O sistema avisa quem está atrasado e o que vence nos próximos dias.',
  },
  {
    key: 'products', to: '/sanidade', done: f.products > 0, count: f.products, optional: true, roles: ['TECN', 'VETE'],
    title: 'Cadastrar vacinas e remédios',
    why: 'A carência informada aqui é a que segura o animal na hora do abate.',
  },
  {
    key: 'my-health', to: '/sanidade', done: f.myHealth > 0, count: f.myHealth, roles: ['VETE'],
    title: 'Registrar a primeira aplicação',
    why: 'A dose entra na ficha do animal e a carência começa a contar sozinha.',
  },
  {
    key: 'my-exam', to: '/exames', done: f.myExams > 0, count: f.myExams, optional: true, roles: ['TECN', 'VETE'],
    title: 'Registrar a primeira coleta de exame',
    why: 'O exame fica esperando o resultado, e o positivo é avisado.',
  },
  {
    key: 'my-notice', to: '/avisos', done: f.myNotices > 0, count: f.myNotices, optional: true, roles: HERD,
    title: 'Mandar o primeiro aviso do campo',
    why: 'Cerca caída, falta de água ou animal doente chegam na hora a quem resolve.',
  },
  {
    key: 'my-trough', to: '/cocho', done: f.myTroughReadings > 0, count: f.myTroughReadings, optional: true, roles: HERD,
    title: 'Anotar a primeira leitura de cocho',
    why: 'Para quem trata no cocho: a sobra de hoje ajuda a acertar o trato de amanhã.',
  },
];

const slaughterhouse = (f: Facts): Draft[] => [
  {
    key: 'receive', to: '/embarques', done: f.received > 0, count: f.received,
    title: 'Receber o primeiro embarque',
    why: 'Conferir quem chegou passa os animais para a sua planta.',
  },
  {
    key: 'slaughter', to: '/abate', done: f.slaughters > 0, count: f.slaughters,
    title: 'Registrar o primeiro abate',
    why: 'Liga o animal que chegou à carcaça que sai.',
  },
  {
    key: 'cut-lot', to: '/abate', done: f.cutLots > 0, count: f.cutLots,
    title: 'Montar o primeiro lote de cortes',
    why: 'Gera a etiqueta com o código que mostra de onde veio a carne.',
  },
];

// Quem só confere não registra nada: o sinal é ter feito o passeio da tela, que
// fica guardado nas preferências da pessoa.
const reader = (f: Facts): Draft[] => [
  {
    key: 'see-proofs', to: '/provas', done: f.tours.includes('provas'),
    title: 'Aprender a conferir um registro',
    why: 'A conferência mostra se um registro foi mudado depois de feito.',
  },
  {
    key: 'see-reports', to: '/relatorios', done: f.tours.includes('relatorios'),
    title: 'Conhecer os relatórios',
    why: 'Rebanho, peso, sanidade e viagens, na tela, impressos ou em planilha.',
  },
  {
    key: 'my-phone', to: '/perfil', done: f.myPhone,
    title: 'Completar os seus dados',
    why: 'Com o telefone, quem administra consegue falar com você.',
  },
];

const driver = (f: Facts): Draft[] => [
  {
    key: 'driver-app', to: '/perfil', done: f.myDevice,
    title: 'Entrar no aplicativo do celular',
    why: 'Toque no caminhão da tela de entrada e digite o código que a fazenda mandou.',
  },
  {
    key: 'driver-trip', to: '/viagens', done: f.myCheckpoints > 0, count: f.myCheckpoints,
    title: 'Abrir a viagem e mandar um aviso',
    why: 'A fazenda sabe onde você está sem precisar ligar.',
  },
  {
    key: 'driver-tracking', to: '/viagens', done: f.myPositions,
    title: 'Ligar o rastreio no celular',
    why: 'O celular mostra o caminho sozinho enquanto a viagem estiver aberta.',
  },
];

const platform = (f: Facts): Draft[] => [
  {
    key: 'two-step', to: '/perfil', done: f.myTwoStep,
    title: 'Ligar a verificação em duas etapas',
    why: 'Sua conta cuida de todos os clientes. Só a senha é pouco.',
  },
  {
    key: 'client', to: '/clientes', done: f.clients > 0, count: f.clients,
    title: 'Cadastrar o primeiro cliente',
    why: 'Cria a conta e a senha provisória de quem vai administrar.',
  },
  {
    key: 'client-at-work', to: '/clientes', done: f.clientsAtWork > 0, count: f.clientsAtWork,
    title: 'Ver o primeiro cliente registrando',
    why: 'Quando o último registro aparece na lista, o cliente já está usando.',
  },
  {
    key: 'team', to: '/pessoas', done: f.team > 1, count: f.team, optional: true,
    title: 'Cadastrar outra pessoa da equipe',
    why: 'Se você perder o acesso, só outra pessoa da plataforma devolve.',
  },
];

/** Passos de quem está na sessão, só com o que essa pessoa pode mesmo fazer. */
export function stepsFor(user: AuthPrincipal, facts: Facts): Step[] {
  const has = (...roles: string[]) => roles.some((role) => user.roles.includes(role));
  const drafts = user.organizationType === 'FOUNDATION' && !user.support ? platform(facts)
    // O suporte arruma cadastro; o que é registro de campo fica com a fazenda (Doc 7 §6).
    : user.support ? owner(user, facts).filter((step) => ['organization', 'farm', 'people', 'fleet'].includes(step.key))
      .map((step) => ({ ...step, roles: undefined }))
      : has('PROD', 'ADMO') ? owner(user, facts)
        : has('OPER', 'TECN', 'VETE') ? field(facts)
          : has('FRIG') ? slaughterhouse(facts)
            : has('CERT', 'AUDI') ? reader(facts)
              : has('TRAN') ? driver(facts) : [];
  const reaches = ({ to, roles }: Draft) => !AREA[to] || (roles
    ? user.areas[AREA[to]] === 'WRITE' : user.areas[AREA[to]] !== 'NONE');
  return drafts
    .filter((step) => (!step.roles || has(...step.roles)) && reaches(step) && inPlan(user, step))
    .map(({ roles: _, ...step }) => ({ ...step, optional: step.optional ?? false }));
}
