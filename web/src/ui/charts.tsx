import './charts.css';

import { Table2 } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';

import { date, number, NONE } from '../lib/format';

/** Colunas por dia. Só o máximo é rotulado; o resto aparece ao passar o mouse. */
export function DayBars({ days }: { days: { day: string; count: number }[] }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const height = 170;
  const base = height - 24;
  const max = Math.max(1, ...days.map((day) => day.count));
  const step = width / days.length;
  const short = (day: string) => `${day.slice(8)}/${day.slice(5, 7)}`;
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const peak = days.findIndex((day) => day.count === max);
  return (
    <div ref={box}><svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${total} registros nos últimos ${days.length} dias; maior dia com ${max}`}>
      <line x1="0" x2={width} y1={base} y2={base} stroke="var(--line)" />
      {days.map((day, index) => {
        const barHeight = (day.count / max) * (base - 22);
        return (
          <g key={day.day}>
            <title>{`${short(day.day)}: ${number(day.count)} registros`}</title>
            <rect x={index * step} y="0" width={step} height={base} fill="transparent" />
            {day.count > 0 && (
              <rect x={index * step + 2} y={base - barHeight} width={Math.max(2, step - 4)} height={barHeight} rx="3" fill={index === peak ? 'var(--tag-deep)' : 'var(--sage)'} />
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
    </svg></div>
  );
}

/** `note` explica a linha embaixo do nome; valor negativo (perda de peso) sai em barro. */
export function Bars({ rows, digits = 0 }: { rows: { label: string; value: number; note?: string }[]; digits?: number }) {
  // Conta inteira nunca vira barra cheia com 0; valor quebrado usa a própria escala.
  const max = Math.max(digits ? 0.001 : 1, ...rows.map((row) => Math.abs(row.value)));
  return (
    <div className="bars">
      {rows.map((row, index) => (
        <div key={index}>
          <span>{row.label}{row.note && <small>{row.note}</small>}</span>
          <i className={row.value < 0 ? 'loss' : undefined} style={{ width: `${(Math.abs(row.value) / max) * 100}%` }} />
          <b>{number(row.value, digits)}</b>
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
  const day = (at: number) => date(new Date(at).toISOString());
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

/* ------------------------------------------------------------ indicadores */

const PAPER_WIDTH = 560;

/**
 * Largura real do gráfico: desenhado no tamanho em que aparece, a letra não
 * encolhe no celular. Escondido ou no papel vale uma largura fixa.
 */
function useWidth(box: RefObject<HTMLElement>): number {
  const [width, setWidth] = useState(PAPER_WIDTH);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => { if (node.clientWidth > 0) setWidth(node.clientWidth); };
    const paper = () => flushSync(() => setWidth(node.closest('.chart-card:not(.full)') ? PAPER_WIDTH / 2 : PAPER_WIDTH));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener('beforeprint', paper);
    window.addEventListener('afterprint', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('beforeprint', paper);
      window.removeEventListener('afterprint', measure);
    };
  }, [box]);
  return width;
}

/** Marcas redondas do eixo, sempre com o zero quando ele está dentro. */
function ticksFor(low: number, high: number, whole: boolean): number[] {
  const rough = (high - low || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(whole ? 1 : 0, [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough)!);
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: Math.max(1, last - first) + 1 }, (_, index) => Number(((first + index) * step).toPrecision(12)));
}

/** Ponto em foco: mouse, dedo ou setas do teclado. O dedo deixa a dica aberta até tocar fora. */
function usePointed(count: number, left: number, step: number) {
  const [at, setAt] = useState<number | null>(null);
  const clamp = (index: number) => Math.min(count - 1, Math.max(0, index));
  const follow = (event: PointerEvent<SVGSVGElement>) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setAt(clamp(Math.floor((x - left) / step)));
  };
  return {
    at: at !== null && at < count ? at : null,
    handlers: {
      tabIndex: 0,
      onPointerMove: follow,
      onPointerDown: follow,
      onPointerLeave: (event: PointerEvent) => { if (event.pointerType === 'mouse') setAt(null); },
      onFocus: () => setAt((current) => current ?? count - 1),
      onBlur: () => setAt(null),
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === 'Escape') setAt(null);
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        setAt((current) => clamp((current ?? count) + (event.key === 'ArrowLeft' ? -1 : 1)));
      },
    },
  };
}

type TipRow = { name: string; value: string; color?: string };

function Tip({ x, width, title, rows }: { x: number; width: number; title: string; rows: TipRow[] }) {
  return (
    <div className="chart-tip" role="status" style={x > width / 2 ? { right: width - x + 10 } : { left: x + 10 }}>
      <strong>{title}</strong>
      {rows.map((row) => (
        <span key={row.name}>
          <i style={{ background: row.color ?? 'transparent' }} />
          <b>{row.value}</b>
          {row.name}
        </span>
      ))}
    </div>
  );
}

export type Series = {
  name: string;
  /** Variável de cor do projeto, `var(--…)`. */
  color: string;
  values: number[];
  /** Abaixo do zero: o que saiu. */
  down?: boolean;
};

/** Mostra só os rótulos que cabem, contando de trás: o último mês sempre aparece. */
function shows(index: number, count: number, step: number, room: number): boolean {
  return (count - 1 - index) % Math.max(1, Math.ceil(room / step)) === 0;
}

const top = (x: number, y: number, width: number, height: number, down: boolean) => {
  const r = Math.min(4, width / 2, height);
  return down
    ? `M${x} ${y}h${width}v${height - r}q0 ${r} ${-r} ${r}h${2 * r - width}q${-r} 0 ${-r} ${-r}z`
    : `M${x} ${y + height}v${r - height}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}v${height - r}z`;
};

/**
 * Colunas empilhadas. `details` abre a dica em mais linhas do que as séries;
 * `mark` é uma linha de referência na vertical (peso de venda).
 */
export function Columns({ labels, titles = labels, series, unit, summary, details, height = 230, wide, mark }: {
  labels: string[];
  titles?: string[];
  series: Series[];
  unit: string;
  /** Leitura do gráfico inteiro para quem ouve a tela. */
  summary: string;
  details?: (index: number) => TipRow[];
  height?: number;
  /** Faixas vizinhas (distribuição): colunas largas, quase encostadas. */
  wide?: boolean;
  mark?: { at: number; label: string };
}) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const sum = (index: number, down: boolean) =>
    series.reduce((total, item) => total + (!!item.down === down ? item.values[index] ?? 0 : 0), 0);
  const highest = Math.max(1, ...labels.map((_, index) => sum(index, false)));
  const lowest = Math.max(0, ...labels.map((_, index) => sum(index, true)));
  const ticks = ticksFor(-lowest, highest, true);
  const pad = { left: 12 + 7.5 * Math.max(...ticks.map((tick) => number(Math.abs(tick)).length)), top: mark ? 26 : 14, bottom: 26 };
  const min = ticks[0]!;
  const max = ticks.at(-1)!;
  const y = (value: number) => pad.top + ((max - value) / (max - min)) * (height - pad.top - pad.bottom);
  const step = (width - pad.left) / labels.length;
  const bar = wide ? step - 2 : Math.min(28, step * 0.62);
  const { at, handlers } = usePointed(labels.length, pad.left, step);
  const peak = labels.findIndex((_, index) => sum(index, false) === highest);
  const markX = mark ? pad.left + mark.at * step : 0;
  return (
    <div className="chart-box" ref={box}>
      <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary} {...handlers}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width} y1={y(tick)} y2={y(tick)} stroke={tick === 0 && min < 0 ? 'var(--field-line)' : 'var(--line)'} />
            <text className="num" x={pad.left - 8} y={y(tick) + 4} textAnchor="end">{number(Math.abs(tick))}</text>
          </g>
        ))}
        {at !== null && <rect className="chart-band" x={pad.left + at * step} y={pad.top} width={step} height={height - pad.top - pad.bottom} />}
        {labels.map((name, index) => {
          let up = 0;
          let down = 0;
          const visible = series.filter((item) => (item.values[index] ?? 0) > 0);
          const x = pad.left + index * step + (step - bar) / 2;
          return (
            <g key={titles[index]} className={at === index ? 'on' : undefined}>
              {visible.map((item) => {
                const value = item.values[index]!;
                const from = item.down ? down : up;
                if (item.down) down += value; else up += value;
                const last = visible.filter((other) => !!other.down === !!item.down).at(-1) === item;
                const a = item.down ? y(-from) : y(from + value);
                // Dois pixels de papel separam as fatias.
                const size = Math.max(1, Math.abs(y(value) - y(0)) - (from > 0 ? 2 : 0));
                const start = item.down && from > 0 ? a + 2 : a;
                return last
                  ? <path key={item.name} className={item.down ? 'bar down' : 'bar'} style={{ animationDelay: `${index * 18}ms` }} fill={item.color} d={top(x, start, bar, size, !!item.down)} />
                  : <rect key={item.name} className={item.down ? 'bar down' : 'bar'} style={{ animationDelay: `${index * 18}ms` }} fill={item.color} x={x} y={start} width={bar} height={size} />;
              })}
              {shows(index, labels.length, step, Math.max(...labels.map((text) => text.length)) * 7.5 + 8) && (
                <text x={pad.left + index * step + (wide ? 0 : step / 2)} y={height - 7} textAnchor="middle">{name}</text>
              )}
            </g>
          );
        })}
        {!mark && at === null && highest > 0 && peak >= 0 && sum(peak, false) > 0 && (
          <text className="chart-peak" x={pad.left + peak * step + step / 2} y={Math.max(11, y(highest) - 5)} textAnchor="middle">{number(highest)}</text>
        )}
        {mark && (
          <g>
            <line className="chart-mark" x1={markX} x2={markX} y1={18} y2={height - pad.bottom} />
            <text className="chart-peak" x={Math.min(width, Math.max(pad.left, markX))} y={12} textAnchor={markX > width - 90 ? 'end' : markX < 90 ? 'start' : 'middle'}>{mark.label}</text>
          </g>
        )}
      </svg>
      {at !== null && (
        <Tip
          x={pad.left + at * step + step / 2} width={width} title={titles[at]!}
          rows={details ? details(at) : series.map((item) => ({ name: series.length > 1 ? item.name : unit, value: number(item.values[at]), color: item.color }))}
        />
      )}
    </div>
  );
}

/** Linha no tempo. Mês sem dado é um vão, nunca zero. */
export function Trend({ labels, titles = labels, values, unit, digits = 0, summary, details, height = 230, fromZero }: {
  labels: string[];
  titles?: string[];
  values: (number | null)[];
  unit: string;
  digits?: number;
  summary: string;
  details?: (index: number) => TipRow[];
  height?: number;
  fromZero?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const known = values.filter((value): value is number => value !== null);
  const low = Math.min(...known, ...(fromZero ? [0] : []));
  const high = Math.max(...known, ...(fromZero ? [0] : []));
  const ticks = ticksFor(low, high, digits === 0);
  const places = Math.min(digits, Math.max(...ticks.map((tick) => (String(tick).split('.')[1] ?? '').length)));
  const pad = { left: 12 + 7.5 * Math.max(...ticks.map((tick) => number(tick, places).length)), right: 14, top: 22, bottom: 26 };
  const min = ticks[0]!;
  const max = ticks.at(-1)!;
  const step = (width - pad.left - pad.right) / labels.length;
  const x = (index: number) => pad.left + index * step + step / 2;
  const y = (value: number) => pad.top + ((max - value) / (max - min)) * (height - pad.top - pad.bottom);
  const { at, handlers } = usePointed(labels.length, pad.left, step);
  const runs: number[][] = [];
  values.forEach((value, index) => {
    if (value === null) return;
    if (index > 0 && values[index - 1] !== null) runs.at(-1)!.push(index);
    else runs.push([index]);
  });
  const last = values.reduce<number>((found, value, index) => value === null ? found : index, -1);
  const line = (run: number[]) => run.map((index) => `${x(index)},${y(values[index]!)}`).join(' ');
  const floor = y(Math.max(min, Math.min(0, max)));
  return (
    <div className="chart-box" ref={box}>
      <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary} {...handlers}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width} y1={y(tick)} y2={y(tick)} stroke={tick === 0 && min < 0 ? 'var(--field-line)' : 'var(--line)'} />
            <text className="num" x={pad.left - 8} y={y(tick) + 4} textAnchor="end">{number(tick, places)}</text>
          </g>
        ))}
        {labels.map((name, index) => shows(index, labels.length, step, Math.max(...labels.map((text) => text.length)) * 7.5 + 8) && (
          <text key={titles[index]} x={x(index)} y={height - 7} textAnchor="middle">{name}</text>
        ))}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={pad.top} y2={height - pad.bottom} stroke="var(--field-line)" />}
        {runs.map((run) => (
          <g key={run[0]}>
            {run.length > 1 && <polygon className="chart-area" points={`${x(run[0]!)},${floor} ${line(run)} ${x(run.at(-1)!)},${floor}`} />}
            <polyline className="chart-line" pathLength={1} points={line(run)} />
          </g>
        ))}
        {values.map((value, index) => value !== null && (index === last || index === at || runs.some((run) => run.length === 1 && run[0] === index)) && (
          <circle key={index} className="chart-dot" cx={x(index)} cy={y(value)} r="5" />
        ))}
        {at === null && last >= 0 && (
          <text className="chart-peak" x={Math.min(width - 2, x(last) + step / 2)} y={y(values[last]!) - 11} textAnchor="end">{number(values[last], digits)}</text>
        )}
      </svg>
      {at !== null && (
        <Tip
          x={x(at)} width={width} title={titles[at]!}
          rows={details ? details(at) : [{ name: unit, value: number(values[at], digits), color: 'var(--sage)' }]}
        />
      )}
    </div>
  );
}

export type Part = { name: string; color: string };

/** Um todo dividido em partes, uma barra por linha. A fatia estreita só mostra o número na dica e na tabela. */
export function Split({ parts, rows }: { parts: Part[]; rows: { label?: string; note?: string; values: number[] }[] }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const max = Math.max(1, ...rows.map((row) => row.values.reduce((sum, value) => sum + value, 0)));
  const fits = (value: number) => (value / max) * width > number(value).length * 8 + 16;
  return (
    <div className="split" ref={box}>
      {rows.map((row, index) => {
        const total = row.values.reduce((sum, value) => sum + value, 0);
        return (
          <div key={index}>
            {row.label && <p><span>{row.label}</span>{row.note && <small>{row.note}</small>}</p>}
            <div
              className="split-bar" style={{ width: `${(total / max) * 100}%` }} role="img"
              aria-label={`${row.label ? `${row.label}: ` : ''}${parts.map((part, at) => `${number(row.values[at])} ${part.name}`).join(', ')}`}
            >
              {parts.map((part, at) => (row.values[at] ?? 0) > 0 && (
                <i key={part.name} title={`${part.name}: ${number(row.values[at])}`} style={{ flexGrow: row.values[at], background: part.color, color: part.color.replace('--', '--on-') }}>
                  {fits(row.values[at]!) && number(row.values[at])}
                </i>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Legend({ parts }: { parts: Part[] }) {
  return (
    <ul className="chart-legend">
      {parts.map((part) => <li key={part.name}><i style={{ background: part.color }} />{part.name}</li>)}
    </ul>
  );
}

export type Numbers = { head: string[]; rows: (string | number | null)[][] };

/**
 * Cartão de um indicador: a pergunta, a resposta escrita, o desenho e, para
 * quem prefere, os números em tabela.
 */
export function ChartCard({ question, answer, unit, detail, legend, numbers, note, size = 'half', children }: {
  question: string;
  answer?: string;
  unit?: string;
  detail?: ReactNode;
  legend?: Part[];
  numbers?: Numbers;
  note?: ReactNode;
  size?: 'full' | 'large' | 'half' | 'small';
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className={`card chart-card ${size}`} aria-labelledby={id} data-guia="indicadores-grafico">
      <header>
        <h3 id={id}>{question}</h3>
        {numbers && (
          <button type="button" className="chart-numbers" aria-pressed={open} onClick={() => setOpen(!open)}>
            <Table2 size={17} aria-hidden />{open ? 'Ver gráfico' : 'Ver números'}
          </button>
        )}
      </header>
      {answer !== undefined && <p className="chart-answer"><strong>{answer}</strong>{answer !== NONE && unit && <> {unit}</>}</p>}
      {detail && <p className="soft">{detail}</p>}
      {open && numbers ? (
        <div className={`chart-table${numbers.head.length > 4 ? ' many' : ''}`}>
          <table>
            <thead><tr>{numbers.head.map((name, index) => <th key={name} className={index ? 'num' : undefined}>{name}</th>)}</tr></thead>
            <tbody>
              {numbers.rows.map((row, index) => (
                <tr key={index}>{row.map((cell, at) => <td key={at} data-name={numbers.head[at]} className={at ? 'num' : undefined}>{typeof cell === 'number' ? number(cell) : cell ?? NONE}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-body">
          {legend && <Legend parts={legend} />}
          {children}
        </div>
      )}
      {note && <p className="chart-note">{note}</p>}
    </section>
  );
}
