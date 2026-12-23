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
