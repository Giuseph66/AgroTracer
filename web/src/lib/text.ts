/** Texto para comparar em buscas: sem acento, sem maiúscula, sem espaço sobrando. */
export const plain = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Como chamar a pessoa. Tratamento abreviado não é nome: "Dra. Carla". */
export const firstName = (name: string) => name.trim().match(/^\S+\.\s+\S+|^\S+/)?.[0].replace(/\s+/, ' ') ?? '';
