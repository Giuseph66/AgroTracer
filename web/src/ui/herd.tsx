import { groundOf, PHONE, useStage } from './stage';

const FILES = import.meta.glob<string>('../assets/rebanho/*.svg', { eager: true, query: '?url', import: 'default' });

/** Silhuetas de animais reais, em domínio público (PhyloPic): largura por altura. */
const SHAPE = { zebu: 1.246, vaca: 1.281, bezerro: 1.476, bufalo: 1.848, cavalo: 1.46, cabra: 0.995, ovelha: 1.264, porco: 1.67, galinha: 0.859, galo: 0.906 } as const;
type Kind = keyof typeof SHAPE;
/** Bicho, lugar na largura da tela, altura em relação ao boi, virado. */
type Beast = [Kind, number, number, boolean?];
const WIDE: Beast[] = [
  ['bufalo', 0.06, 0.92, true], ['cabra', 0.145, 0.66], ['cavalo', 0.232, 1.04, true], ['zebu', 0.35, 1.12], ['bezerro', 0.436, 0.68], ['galinha', 0.49, 0.32, true], ['vaca', 0.552, 0.92],
  ['porco', 0.655, 0.54], ['ovelha', 0.735, 0.62, true], ['galo', 0.795, 0.38], ['ovelha', 0.862, 0.64], ['zebu', 0.945, 1.04],
];
/** Tela baixa: o brinco chega ao chão, e o rebanho inteiro cabe ao lado dele. */
const BESIDE: Beast[] = [
  ['bufalo', 0.1, 0.92, true], ['cabra', 0.225, 0.66], ['cavalo', 0.35, 1.04, true], ['zebu', 0.52, 1.12],
  ['galinha', 0.62, 0.32, true], ['porco', 0.7, 0.54], ['galo', 0.775, 0.38], ['ovelha', 0.85, 0.62, true], ['bezerro', 0.945, 0.6],
];
/** Celular em pé: os que cabem lado a lado sem virar formiga. */
const NARROW: Beast[] = [
  ['cavalo', 0.105, 1.04, true], ['cabra', 0.245, 0.66], ['zebu', 0.4, 1.12], ['galinha', 0.51, 0.34, true],
  ['porco', 0.61, 0.54], ['galo', 0.715, 0.4], ['ovelha', 0.81, 0.62, true], ['bezerro', 0.93, 0.62],
];
const LAP = 14;
const HEX = Array.from({ length: 6 }, (_, side) => { const a = ((side * 60 - 90) * Math.PI) / 180; return `${Math.cos(a).toFixed(4)},${Math.sin(a).toFixed(4)}`; }).join(' ');

/** Os bichos no horizonte, cada um com o seu elo na corrente que corre no chão. */
export function Herd() {
  const { w, h, left, right, bottom, brand } = useStage();
  const phone = w < PHONE;
  const ground = groundOf(w, h);
  const floor = h - ground;
  const full = phone ? Math.min(52, w * 0.118) : Math.min(108, h * 0.105, w * 0.062);
  // Só há "ao lado" quando a marca e o brinco estão em duas colunas.
  const beside = left > w * 0.3 && bottom > floor - full * 0.72;
  // O mais alto do rebanho não encosta no rodapé da marca.
  const unit = beside ? Math.min(full, left * 0.1, (floor - brand - 6) / 1.12) : full;
  if (unit < 22) return null;
  const herd: Beast[] = phone ? NARROW : beside ? BESIDE.map(([kind, x, size, flip]) => [kind, (x * left) / w, size, flip]) : WIDE;
  if (beside && w - right > unit * 1.05) herd.push(['cabra', (right + w) / 2 / w, 0.7]);
  const node = phone ? 8 : 12, sway = phone ? 4 : 7;
  const chain = floor + ground * 0.55;
  const at = herd.map(([, x], i) => [x * w, chain + (i % 2 ? -sway : sway)] as const);
  const line = `M-20 ${chain}${at.map(([x, y]) => `L${x} ${y}`).join('')}L${w + 20} ${chain}`;
  return (
    <svg className="login-herd" viewBox={`0 0 ${w} ${h}`} aria-hidden focusable="false">
      {herd.map(([kind, x, size, flip], i) => {
        const tall = unit * size, wide = tall * SHAPE[kind];
        return <image key={i} href={FILES[`../assets/rebanho/${kind}.svg`]} width={wide} height={tall} transform={`translate(${x * w} ${floor + 3 - tall}) scale(${flip ? -1 : 1} 1) translate(${-wide / 2} 0)`} />;
      })}
      <path d={line} className="herd-glow" />
      <path d={line} className="herd-line" />
      <path d={line} className="herd-run" pathLength={100} style={{ animationDuration: `${LAP}s` }} />
      {at.map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`} className="herd-link" style={{ animationDelay: `${(LAP * (x + 20)) / (w + 40) - LAP}s`, animationDuration: `${LAP}s` }}>
          <line y1={floor - y + 6} y2={1 - node} stroke="currentColor" strokeWidth={1.4} strokeDasharray="2 4" />
          <polygon points={HEX} transform={`scale(${node})`} />
          <circle r={node * 0.28} fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}
