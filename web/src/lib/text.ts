/** Texto para comparar em buscas: sem acento, sem maiúscula, sem espaço sobrando. */
export const plain = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
