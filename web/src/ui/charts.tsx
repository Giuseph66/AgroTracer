import { number } from '../lib/format';

/** Colunas por dia. Só o máximo é rotulado; o resto aparece ao passar o mouse. */
export function DayBars({ days }: { days: { day: string; count: number }[] }) {
  const width = 640;
  const height = 170;
  const base = height - 24;
  const max = Math.max(1, ...days.map((day) => day.count));
  const step = width / days.length;
  const short = (day: string) => `${day.slice(8)}/${day.slice(5, 7)}`;
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const peak = days.findIndex((day) => day.count === max);
  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${total} registros nos últimos ${days.length} dias; maior dia com ${max}`}>
      <line x1="0" x2={width} y1={base} y2={base} stroke="var(--line)" />
      {days.map((day, index) => {
        const barHeight = (day.count / max) * (base - 22);
        return (
          <g key={day.day}>
            <title>{`${short(day.day)}: ${number(day.count)} registros`}</title>
            <rect x={index * step} y="0" width={step} height={base} fill="transparent" />
            {day.count > 0 && (
              <rect x={index * step + 2} y={base - barHeight} width={step - 4} height={barHeight} rx="3" fill={index === peak ? 'var(--tag-deep)' : 'var(--sage)'} />
            )}
            {index === peak && day.count > 0 && (
              <text x={Math.min(width - 16, Math.max(16, index * step + step / 2))} y={base - barHeight - 7} textAnchor="middle" style={{ fontWeight: 700, fill: 'var(--ink)' }}>{number(day.count)}</text>
            )}
            {(index === 0 || index === days.length - 1 || index === Math.floor(days.length / 2)) && (
              <text x={index === 0 ? 0 : index === days.length - 1 ? width : index * step + step / 2} y={height - 5} textAnchor={index === 0 ? 'start' : index === days.length - 1 ? 'end' : 'middle'}>{short(day.day)}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function Bars({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className="bars">
      {rows.map((row) => (
        <div key={row.label}>
          <span>{row.label}</span>
          <i style={{ width: `${(row.value / max) * 100}%` }} />
          <b>{number(row.value)}</b>
        </div>
      ))}
    </div>
  );
}

/** Curva de peso. Pesagem corrigida aparece vazada, fora da linha. */
export function WeightLine({ points }: { points: { at: string; kg: number; valid: boolean; label: string }[] }) {
  const width = 640;
  const height = 220;
  const pad = { left: 44, right: 14, top: 20, bottom: 26 };
  const times = points.map((point) => new Date(point.at).getTime());
  const weights = points.map((point) => point.kg);
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  const low = Math.floor(Math.min(...weights) / 20) * 20;
  const high = Math.max(low + 20, Math.ceil(Math.max(...weights) / 20) * 20);
  const x = (at: number) => t1 === t0 ? width / 2 : pad.left + ((at - t0) / (t1 - t0)) * (width - pad.left - pad.right);
  const y = (kg: number) => pad.top + ((high - kg) / (high - low)) * (height - pad.top - pad.bottom);
  const valid = points.filter((point) => point.valid);
  const day = (at: number) => new Date(at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Curva de peso com ${valid.length} pesagens`}>
      {[low, (low + high) / 2, high].map((tick) => (
        <g key={tick}>
          <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
          <text x={pad.left - 8} y={y(tick) + 4} textAnchor="end">{number(tick)}</text>
        </g>
      ))}
      <polyline fill="none" stroke="var(--sage)" strokeWidth="2.5" strokeLinejoin="round" points={valid.map((point) => `${x(new Date(point.at).getTime())},${y(point.kg)}`).join(' ')} />
      {points.map((point, index) => (
        <circle key={index} cx={x(times[index]!)} cy={y(point.kg)} r="5" fill={point.valid ? 'var(--sage)' : 'var(--paper)'} stroke={point.valid ? 'var(--paper)' : 'var(--clay)'} strokeWidth="2">
          <title>{point.label}</title>
        </circle>
      ))}
      <text x={pad.left} y={height - 6}>{day(t0)}</text>
      {t1 !== t0 && <text x={width - pad.right} y={height - 6} textAnchor="end">{day(t1)}</text>}
    </svg>
  );
}
