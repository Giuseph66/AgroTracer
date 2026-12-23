/** Contas do painel de abate. Só entram registros: o que falta fica de fora e é contado. */

export type Kill = {
  slaughterDate: string;
  lastWeightKg: number | null;
  carcassWeightKg: number | null;
  condemnedKg: number | null;
  plantName: string | null;
  herdLot: string | null;
};

/** Uma arroba de carcaça são 15 kg. */
export const ARROBA_KG = 15;

export type Summary = {
  head: number;
  live: number | null;
  liveHead: number;
  carcass: number | null;
  carcassHead: number;
  /** Só com quem tem os dois pesos: somas de grupos diferentes dariam número falso. */
  yield: number | null;
  yieldHead: number;
  arrobas: number | null;
  condemned: number | null;
  condemnedHead: number;
};

const sum = (values: (number | null)[]) => {
  const known = values.filter((value): value is number => value !== null);
  return { total: known.length ? known.reduce((a, b) => a + b, 0) : null, count: known.length };
};

export function summarize(rows: Kill[]): Summary {
  const live = sum(rows.map((row) => row.lastWeightKg));
  const carcass = sum(rows.map((row) => row.carcassWeightKg));
  const both = rows.filter((row) => row.carcassWeightKg !== null && row.lastWeightKg);
  const condemned = sum(rows.map((row) => row.condemnedKg));
  return {
    head: rows.length,
    live: live.total,
    liveHead: live.count,
    carcass: carcass.total,
    carcassHead: carcass.count,
    yield: both.length
      ? (both.reduce((a, row) => a + row.carcassWeightKg!, 0) / both.reduce((a, row) => a + row.lastWeightKg!, 0)) * 100
      : null,
    yieldHead: both.length,
    arrobas: carcass.total === null ? null : carcass.total / ARROBA_KG,
    condemned: condemned.total,
    condemnedHead: condemned.count,
  };
}

const shift = (day: string, days: number) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

export type Range = { from: string; to: string };

/** O período escolhido. Vazio dos dois lados é "tudo". */
export function rangeOf(period: string, from: string, to: string, today: string): Range {
  if (period === 'tudo') return { from: '', to: '' };
  if (period === 'datas') return { from, to };
  const days = Number(period) || 365;
  return { from: shift(today, 1 - days), to: today };
}

export const within = (day: string, { from, to }: Range) => (!from || day >= from) && (!to || day <= to);

/** O mesmo tamanho, logo antes. Sem as duas pontas não há o que comparar. */
export function previous({ from, to }: Range): Range | null {
  if (!from || !to || from > to) return null;
  const length = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  return { from: shift(from, -length), to: shift(from, -1) };
}

/** Junta por um campo, do maior para o menor. */
export function groupBy<T extends Kill>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return [...groups].map(([name, items]) => ({ name, ...summarize(items) }))
    .sort((a, b) => b.head - a.head || a.name.localeCompare(b.name));
}

/** Meses seguidos entre o primeiro e o último abate, sem pular os vazios. */
export function byMonth(rows: Kill[]) {
  if (rows.length === 0) return [];
  const months = rows.map((row) => row.slaughterDate.slice(0, 7)).sort();
  const out: (Summary & { month: string })[] = [];
  let [year, month] = months[0]!.split('-').map(Number) as [number, number];
  const last = months.at(-1)!;
  for (;;) {
    const id = `${year}-${String(month).padStart(2, '0')}`;
    out.push({ month: id, ...summarize(rows.filter((row) => row.slaughterDate.startsWith(id))) });
    if (id >= last) return out;
    if (++month > 12) { month = 1; year++; }
  }
}
