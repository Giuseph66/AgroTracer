/** Busca de texto das listas paginadas no servidor: mesma regra da busca do site. */

const ACCENTED = 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ';
const BARE = 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc';

/** Condição SQL: cada palavra do parâmetro `$n` (text[]) aparece em algum dos campos. Parâmetro nulo = sem busca. */
export const matchesAll = (parameter: string, fields: string[]) =>
  `(${parameter}::text[] IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(${parameter}::text[]) word
     WHERE lower(translate(concat_ws(' ', ${fields.join(', ')}), '${ACCENTED}', '${BARE}')) NOT LIKE word))`;

/** As palavras escritas, sem acento, prontas para o `LIKE`; `?q=a&q=b` chega como lista e é ignorado. */
export function searchWords(value: unknown): string[] | null {
  if (typeof value !== 'string') return null;
  const words = value.slice(0, 200).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/\s+/).filter(Boolean).slice(0, 8);
  // `%` e `_` escritos pela pessoa são letras, não curingas.
  return words.length ? words.map((word) => `%${word.replace(/[\\%_]/g, '\\$&')}%`) : null;
}

/** Linhas por página escolhidas no site; qualquer outro valor vira o padrão. */
export function pageSizeOf(value: unknown): number {
  const size = Number(value);
  return [15, 30, 50, 100, 150, 300, 500].includes(size) ? size : 50;
}

/** Nomes dos registros como o site os mostra (web/src/lib/labels.ts), para o diário achar por eles. */
const EVENT_NAMES: Record<string, string> = {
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
  FIELD_NOTICE: 'Aviso do campo',
  TROUGH_READING: 'Leitura de cocho',
  PADDOCK_COUNT: 'Contagem do pasto',
  PADDOCK_ROUND: 'Ronda do pasto',
  RAIN_READING: 'Chuva',
  HEAT_OBSERVED: 'Cio',
  WEANING: 'Desmame',
  SUPPLY_PLACED: 'Sal ou ração no cocho',
  CUSTODY_TRANSFERRED: 'Troca de custódia',
  GTA_REGISTERED: 'GTA informada',
  SLAUGHTER: 'Abate',
  DEATH: 'Morte',
  CARCASS_CREATED: 'Carcaça',
  CUT_LOT_CREATED: 'Lote de cortes',
  DOCUMENT_ATTACHED: 'Documento anexado',
  CORRECTED: 'Correção',
};

export const eventName = (column: string) =>
  `CASE ${column} ${Object.entries(EVENT_NAMES).map(([code, name]) => `WHEN '${code}' THEN '${name}'`).join(' ')} END`;
