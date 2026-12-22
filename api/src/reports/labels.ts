/** Palavras dos arquivos entregues a pessoas; o JSON do dossiê mantém os códigos. */
const EVENTS: Record<string, string> = {
  REGISTER_ANIMAL: 'Cadastro do animal',
  LINK_IDENTIFIER: 'Brinco colocado',
  REIDENTIFICATION: 'Troca de brinco',
  CORRECT_REGISTRATION: 'Correção do cadastro',
  WEIGHING: 'Pesagem',
  LOT_CHANGE: 'Troca de lote',
  PADDOCK_CHANGE: 'Troca de pasto',
  DIET_CHANGE: 'Troca de dieta',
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
  GTA_REGISTERED: 'GTA informada',
  SLAUGHTER: 'Abate',
  DEATH: 'Morte',
  DOCUMENT_ATTACHED: 'Documento anexado',
  CORRECTED: 'Correção',
};

const STATUS: Record<string, string> = {
  ACTIVE: 'Na fazenda',
  QUARANTINED: 'Em quarentena',
  IN_TRANSIT: 'Em viagem',
  SLAUGHTERED: 'Abatido',
  DEAD: 'Morto',
  CLOSED: 'Encerrado',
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

const DAY = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeZone: 'America/Sao_Paulo',
});
const MOMENT = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
});

export const day = (value: unknown) => value ? DAY.format(new Date(value as string)) : '';
/** Horário de Brasília. */
export const moment = (value: unknown) => value ? MOMENT.format(new Date(value as string)) : '';
