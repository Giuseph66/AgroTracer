/** O ajudante: o brinco da marca, com um capim no canto da boca. É com o capim que ele aponta. */
import './character.css';

export type Pose = 'calm' | 'think' | 'point' | 'happy';

export function Character({ pose = 'calm', aim = 0, size = 72, className = '' }: {
  pose?: Pose;
  /** Para onde aponta, em graus: 0 é a direita, 90 é para baixo. */
  aim?: number;
  size?: number;
  className?: string;
}) {
  const turn = (aim * Math.PI) / 180;
  const look = pose === 'point' ? { x: Math.cos(turn) * 4, y: Math.sin(turn) * 4 } : pose === 'think' ? { x: 3, y: -4 } : { x: 0, y: 0 };
  return (
    <svg
      className={`guide-figure ${pose} ${className}`} width={size} height={size * 1.2} viewBox="-8 -2 104 118" aria-hidden
      style={{ '--look-x': `${look.x}px`, '--look-y': `${look.y}px`, '--lean': look.x / 4, '--aim': `${pose === 'point' ? aim : -24}deg` } as React.CSSProperties}
    >
      <g className="guide-swing">
        <path className="guide-edge" d="M27 5h26l5 16 15 8a7 7 0 0 1 4 6v56a9 9 0 0 1-9 9H12a9 9 0 0 1-9-9V35a7 7 0 0 1 4-6l15-8z" />
        <path className="guide-plate" d="M27 3h26l5 16 15 8a7 7 0 0 1 4 6v55a9 9 0 0 1-9 9H12a9 9 0 0 1-9-9V33a7 7 0 0 1 4-6l15-8z" />
        <path className="guide-shine" d="M10 36a4 4 0 0 1 2.4-3.700l12.6-6" />
        <circle className="guide-collar" cx="40" cy="16" r="8.5" />
        <circle className="guide-hole" cx="40" cy="16" r="4.8" />
        <g className="guide-face">
          {/* A chave refaz o elemento a cada mudança de jeito: ele pisca uma vez e para. */}
          <g key={`${pose}${Math.round(aim / 45)}`} className="guide-eyes">
            <g className="guide-open">
              <ellipse cx="28" cy="51" rx="4.6" ry="7" /><ellipse cx="52" cy="51" rx="4.6" ry="7" />
              <circle cx="29.6" cy="48" r="1.5" /><circle cx="53.6" cy="48" r="1.5" />
            </g>
            <path className="guide-glad" d="M22 54q6-9 12 0M46 54q6-9 12 0" />
          </g>
          <path className="guide-mouth" d="M31 69q9 6.5 18 0" />
          <path className="guide-laugh" d="M29 67h22q-1.5 13-11 13t-11-13z" />
          <g className="guide-stalk">
            <path className="guide-stem" d="M48 70q16-1 34 0" />
            <path className="guide-seed" d="M74 70q3-6 7-6-1 5-5 6zM74 70q3 6 7 6-1-5-5-6zM80 70q4-5 9-5-2 5-7 5zM80 70q4 5 9 5-2-5-7-5zM86 70q5-2 9 0-4 2-9 0z" />
          </g>
        </g>
      </g>
    </svg>
  );
}
