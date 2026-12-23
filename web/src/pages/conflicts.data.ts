/** O que cada pendência deixa de fazer e por onde se resolve. O título e o conselho ficam em `PROBLEMS`. */

type Way = { to: string; label: string };

const AREAS: { types: string[]; effect: string; way: Way }[] = [
  { types: ['WEIGHING', 'CORRECTED'], effect: 'O peso não entrou na ficha. Ganho de peso e médias não contam essa pesagem.', way: { to: '/rebanho', label: 'Pesar de novo na ficha do animal' } },
  { types: ['VACCINATION', 'TREATMENT'], effect: 'A dose não consta. A carência não começou e o animal aparece como não tratado.', way: { to: '/sanidade', label: 'Registrar a dose de novo' } },
  { types: ['QUARANTINE', 'RELEASE', 'DIAGNOSIS'], effect: 'A situação de saúde do animal não mudou no sistema.', way: { to: '/sanidade', label: 'Abrir Vacinas e remédios' } },
  { types: ['EXAM'], effect: 'O exame ou o resultado não ficou guardado.', way: { to: '/exames', label: 'Abrir Exames' } },
  { types: ['REGISTER_ANIMAL'], effect: 'O animal não foi cadastrado. Não aparece no rebanho.', way: { to: '/rebanho', label: 'Cadastrar o animal' } },
  { types: ['LINK_IDENTIFIER', 'REIDENTIFICATION', 'CORRECT_REGISTRATION'], effect: 'O brinco, chip ou cadastro continua como estava antes.', way: { to: '/rebanho', label: 'Abrir o animal e registrar de novo' } },
  { types: ['SHIPMENT_DISPATCHED', 'SHIPMENT_RECEIVED', 'SHIPMENT_CANCELLED', 'SHIPMENT_CHECKPOINT', 'PROPERTY_ENTRY', 'PROPERTY_EXIT'], effect: 'O embarque não andou: os animais continuam onde o sistema já dizia.', way: { to: '/embarques', label: 'Abrir Embarques' } },
  { types: ['GTA_REGISTERED'], effect: 'O embarque continua sem essa guia.', way: { to: '/gta', label: 'Abrir GTA' } },
  { types: ['SLAUGHTER', 'CARCASS_CREATED', 'CUT_LOT_CREATED'], effect: 'O abate, a carcaça ou o lote de cortes não foi gravado.', way: { to: '/abate', label: 'Abrir Abate' } },
  { types: ['HEAT_OBSERVED', 'INSEMINATION', 'BREEDING', 'PREGNANCY_CHECK', 'CALVING', 'OFFSPRING_LINK'], effect: 'O histórico de cria do animal não mudou.', way: { to: '/reproducao', label: 'Abrir Reprodução' } },
  { types: ['PADDOCK_CHANGE', 'LOT_CHANGE', 'DIET_CHANGE', 'BODY_SCORE', 'DEATH'], effect: 'O animal continua no mesmo pasto, lote e situação.', way: { to: '/rebanho', label: 'Abrir o animal e registrar de novo' } },
  { types: ['WEANING'], effect: 'O desmame não foi anotado.', way: { to: '/reproducao', label: 'Abrir Reprodução' } },
  { types: ['SUPPLY_PLACED'], effect: 'O sal ou a ração não entrou na lista.', way: { to: '/ronda', label: 'Abrir Ronda e chuva' } },
  { types: ['TROUGH_READING'], effect: 'A leitura do cocho não entrou na conta.', way: { to: '/cocho', label: 'Abrir Leitura de cocho' } },
  { types: ['DOCUMENT_ATTACHED'], effect: 'O arquivo não ficou preso a nada.', way: { to: '/documentos', label: 'Abrir Documentos' } },
  { types: ['FIELD_NOTICE'], effect: 'O aviso não chegou na lista de avisos.', way: { to: '/avisos', label: 'Abrir Avisos do campo' } },
];

export function outcomeOf(eventType: string | undefined, animalId?: string | null): { effect: string; way: Way | null } {
  const area = AREAS.find((item) => item.types.includes(eventType ?? ''));
  if (!area) return { effect: 'O registro não foi gravado.', way: null };
  const way = area.way.to === '/rebanho' && animalId && eventType !== 'REGISTER_ANIMAL'
    ? { ...area.way, to: `/rebanho/${animalId}` } : area.way;
  return { effect: area.effect, way };
}

/** Saída de cabeça, de viagem e de abate se confere uma por uma. A API recusa o mesmo. */
export const oneByOne = (eventType: string | undefined) => /^(SLAUGHTER|DEATH|SHIPMENT_)/.test(eventType ?? '');

export const deviceName = (row: { deviceKind: string; deviceLabel: string | null; deviceModel: string | null }) =>
  row.deviceKind === 'WEB' ? 'Site' : row.deviceLabel || row.deviceModel || 'Celular sem nome';
