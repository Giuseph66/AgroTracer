import './trough.css';

import { useId } from 'react';

/** Cocho visto de lado, com o monte de trato na altura da nota. Sem nota, fica em dúvida. */
export function TroughFigure({ score, max = 3, size = 96 }: { score: number | null | undefined; max?: number; size?: number }) {
  const clip = `trough-${useId().replace(/:/g, '')}`;
  const unknown = score === null || score === undefined;
  // Nota baixa ainda precisa aparecer no desenho.
  const level = unknown || score <= 0 ? 0 : Math.min(1, Math.max(0.16, score / (max || 1)));
  return (
    <svg className="trough-figure" width={size} height={size * (2 / 3)} viewBox="0 0 96 64" role="img"
      aria-label={unknown ? 'Cocho sem leitura' : `Cocho com nota ${score.toLocaleString('pt-BR')}`}>
      <clipPath id={clip}><path d="M6 0H90V24L76 52H20L6 24Z" /></clipPath>
      <g clipPath={`url(#${clip})`}>
        <g className="trough-feed" style={{ transform: `scaleY(${level})` }}>
          <path d="M6 52V35Q22 33 32 24Q48 6 64 24Q74 33 90 35V52Z" fill="var(--tag)" />
          <path d="M28 44h.1M39 33h.1M47 46h.1M55 27h.1M62 40h.1M71 47h.1M44 20h.1M33 49h.1M58 49h.1" stroke="var(--tag-deep)" strokeWidth="4.5" strokeLinecap="round" />
        </g>
      </g>
      {score === 0 && <path d="M30 45q7 4 14 0M52 46q6 3 12 0" fill="none" stroke="var(--sage)" strokeWidth="2.5" strokeLinecap="round" />}
      <path d="M6 24L20 52H76L90 24" fill="none" stroke="var(--ink-soft)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={unknown ? '6 8' : undefined} />
      <path d="M26 53l-5 9M70 53l5 9" stroke="var(--ink-soft)" strokeWidth="4" strokeLinecap="round" />
      {unknown && <text x="48" y="38" textAnchor="middle" className="trough-unknown">?</text>}
    </svg>
  );
}
