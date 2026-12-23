/**
 * Antes e depois, para o "Quem mexeu". Só entra o campo que está na lista:
 * senha, código, telefone, e-mail, documento e posição ficam de fora e
 * aparecem apenas como "mudou" (AGENTS §3.6).
 */
export function changes(
  before: Record<string, unknown>, after: Record<string, unknown>, fields: readonly string[],
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const moved = fields.filter((field) =>
    JSON.stringify(before[field] ?? null) !== JSON.stringify(after[field] ?? null));
  const pick = (from: Record<string, unknown>) =>
    Object.fromEntries(moved.map((field) => [field, from[field] ?? null]));
  return { before: pick(before), after: pick(after) };
}
