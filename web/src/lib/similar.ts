/**
 * Nomes que podem ser da mesma pessoa. Serve só para sugerir: quem junta é
 * quem está na tela. Sem importar nada, para o teste rodar direto no Node.
 */
const words = (name: string) => name
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[\s.]+/).filter((word) => word && !['da', 'de', 'do', 'das', 'dos', 'e'].includes(word));

/** "P." vale "Pereira". */
const fits = (a: string, b: string) => a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b));

export function similarName(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)];
  if (!x.length || !y.length || !fits(x[0]!, y[0]!)) return false;
  return x.length === 1 || y.length === 1 || fits(x[x.length - 1]!, y[y.length - 1]!);
}
