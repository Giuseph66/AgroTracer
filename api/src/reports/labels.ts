/** Palavras dos arquivos entregues a pessoas; o JSON do dossiê mantém os códigos. */
const EVENTS: Record<string, string> = {
  REGISTER_ANIMAL: 'Cadastro do animal',
  LINK_IDENTIFIER: 'Brinco ou chip colocado',
  REIDENTIFICATION: 'Troca de brinco',
  CORRECT_REGISTRATION: 'Correção do cadastro',
  WEIGHING: 'Pesagem',
  LOT_CHANGE: 'Troca de lote',
  PADDOCK_CHANGE: 'Troca de pasto',
  DIET_CHANGE: 'Troca de dieta',
  BODY_SCORE: 'Escore corporal',
  VACCINATION: 'Vacinação',
  EXAM: 'Exame',
  DIAGNOSIS: 'Diagnóstico',
  TREATMENT: 'Tratamento',
  WITHDRAWAL_PERIOD: 'Carência',
  QUARANTINE: 'Quarentena',
  RELEASE: 'Fim da quarentena',
  BREEDING: 'Cobertura',
  INSEMINATION: 'Inseminação',
  PREGNANCY_CHECK: 'Exame de prenhez',
  CALVING: 'Parto',
  OFFSPRING_LINK: 'Vínculo mãe e cria',
  PROPERTY_ENTRY: 'Entrada na propriedade',
  PROPERTY_EXIT: 'Saída da propriedade',
  SHIPMENT_DISPATCHED: 'Embarque',
  SHIPMENT_RECEIVED: 'Recebimento de embarque',
  SHIPMENT_CANCELLED: 'Embarque cancelado',
  SHIPMENT_CHECKPOINT: 'Aviso da viagem',
  GTA_REGISTERED: 'GTA informada',
  SLAUGHTER: 'Abate',
  DEATH: 'Morte',
  CARCASS_CREATED: 'Carcaça',
  CUT_LOT_CREATED: 'Lote de cortes',
  DOCUMENT_ATTACHED: 'Documento anexado',
  CORRECTED: 'Correção',
  FIELD_NOTICE: 'Aviso do campo',
  TROUGH_READING: 'Leitura de cocho',
  PADDOCK_COUNT: 'Contagem do pasto',
  PADDOCK_ROUND: 'Ronda do pasto',
  RAIN_READING: 'Chuva',
  HEAT_OBSERVED: 'Cio',
  WEANING: 'Desmame',
  SUPPLY_PLACED: 'Sal ou ração no cocho',
};

const STATUS: Record<string, string> = {
  ACTIVE: 'Na fazenda',
  QUARANTINED: 'Em quarentena',
  IN_TRANSIT: 'Em viagem',
  SLAUGHTERED: 'Abatido',
  DEAD: 'Morto',
  CLOSED: 'Saiu da fazenda',
};

const BREEDS: Record<string, string> = {
  NELORE: 'Nelore',
  ABERDEEN: 'Aberdeen',
  ANGUS: 'Angus',
  BRAHMAN: 'Brahman',
  GIR: 'Gir',
  GUZERA: 'Guzerá',
  GIROLANDO: 'Girolando',
  HOLSTEIN: 'Holandês',
  CROSSBRED: 'Cruzado',
};

const pick = (table: Record<string, string>) => (value: unknown) =>
  value ? table[String(value)] ?? String(value) : '';

export const eventLabel = pick(EVENTS);
export const statusLabel = pick(STATUS);
export const breedLabel = pick(BREEDS);
export const sexLabel = pick({ F: 'Fêmea', M: 'Macho' });

export function decimal(value: unknown, digits: number): string {
  if (value === null || value === undefined) return '';
  return Number(value).toFixed(digits).replace('.', ',');
}

const format = (value: unknown, zone: string, options: Intl.DateTimeFormatOptions) => value
  ? new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: zone }).format(new Date(value as string))
  : '';

export const day = (value: unknown, zone: string) => format(value, zone, { dateStyle: 'short' });
export const moment = (value: unknown, zone: string) =>
  format(value, zone, { dateStyle: 'short', timeStyle: 'short' });
