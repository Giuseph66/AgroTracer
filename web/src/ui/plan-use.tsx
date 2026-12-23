/** Uso x limite do plano, na ficha da plataforma e na tela do cliente (Doc 26). */
import { number } from '../lib/format';
import { LIMITS, type LimitKey, type Limits } from '../lib/plan';
import '../pages/plans.css';
import { Badge } from './kit';

export function PlanUse({ limits, usage }: { limits: Limits; usage: Record<LimitKey, number> }) {
  return (
    <div className="plan-use">
      {LIMITS.map(({ key, label }) => {
        const limit = limits[key];
        const used = usage[key];
        return (
          <div key={key}>
            <p>
              <span>{label}</span>
              <strong>{limit === null ? number(used) : `${number(used)} de ${number(limit)}`}</strong>
            </p>
            {limit === null
              ? <span className="soft small">Sem limite</span>
              : used > limit
                ? <Badge tone="warn">Acima do limite</Badge>
                : <meter aria-label={label} min={0} max={Math.max(limit, 1)} high={limit * 0.9} optimum={0} value={used} />}
          </div>
        );
      })}
    </div>
  );
}
