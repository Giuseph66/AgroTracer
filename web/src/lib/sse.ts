/** Separa o fluxo de tempo real em mensagens; o resto fica para o próximo pedaço. */
export type Message = { event: string; data: string };

export function readMessages(buffer: string): { messages: Message[]; rest: string } {
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop() ?? '';
  const messages: Message[] = [];
  for (const block of blocks) {
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    // Só dois-pontos é a batida de "estou vivo".
    if (data) messages.push({ event, data });
  }
  return { messages, rest };
}

/** Espera crescente para voltar, com sorteio para não chegarem todos juntos. */
export const retryDelay = (attempt: number, random = Math.random()) =>
  Math.round(Math.min(1000 * 2 ** attempt, 30_000) * (0.7 + random * 0.6));
