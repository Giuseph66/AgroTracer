import { Check, ClipboardCheck, FileText, MapPinned, Minus, ReceiptText, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';

import type { ShipmentStep } from '../../lib/types';
import { Cow, Truck } from '../../ui/field-icons';

export type StepKey = ShipmentStep['key'];

export const STEPS: Record<StepKey, { name: string; short: string; icon: LucideIcon }> = {
  ANIMALS: { name: 'Animais', short: 'Animais', icon: Cow },
  TRUCK: { name: 'Caminhão e motorista', short: 'Caminhão', icon: Truck },
  GTA: { name: 'GTA', short: 'GTA', icon: FileText },
  INVOICE: { name: 'Nota fiscal', short: 'Nota', icon: ReceiptText },
  LOADED: { name: 'Carregamento conferido', short: 'Carregado', icon: ClipboardCheck },
  DEPARTED: { name: 'Saída', short: 'Saiu', icon: MapPinned },
};

/** Onde o caminhão está: a primeira etapa que ainda pede alguma coisa. */
export function currentStep(steps: ShipmentStep[]): StepKey {
  if (steps.at(-1)?.done) return 'DEPARTED';
  return steps.find((step) => !step.done && !step.optional)?.key ?? 'DEPARTED';
}

const words = (step: ShipmentStep) =>
  step.done ? 'feito' : step.optional ? 'não é preciso' : step.required ? 'falta, e sem isso não sai' : 'falta';

/** Etapas que acabaram de ficar prontas com a tela aberta: só elas ganham a batida do carimbo. */
function useFresh(steps: ShipmentStep[]) {
  const [fresh, setFresh] = useState<ReadonlySet<StepKey>>(new Set());
  const before = useRef<ReadonlySet<StepKey> | null>(null);
  const done = steps.filter((step) => step.done).map((step) => step.key).join();
  useEffect(() => {
    const now = new Set(done.split(',').filter(Boolean) as StepKey[]);
    const last = before.current;
    before.current = now;
    if (last) setFresh(new Set([...now].filter((key) => !last.has(key))));
  }, [done]);
  return fresh;
}

/** A estrada do embarque. Sem `onSelect` é só para ver. */
export function Trail({ steps, selected, onSelect }: {
  steps: ShipmentStep[];
  selected?: StepKey;
  onSelect?: (key: StepKey) => void;
}) {
  const fresh = useFresh(steps);
  const at = steps.findIndex((step) => step.key === currentStep(steps));
  // Ao abrir, o caminhão vem do começo da estrada até onde a pasta está.
  const [position, setPosition] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setPosition(at));
    return () => cancelAnimationFrame(frame);
  }, [at]);

  return (
    <div className="trail" style={{ '--at': position, '--steps': steps.length } as CSSProperties}>
      <div className="trail-road" aria-hidden><i /></div>
      <div className="trail-truck" aria-hidden><Truck size={34} /></div>
      <ol>
        {steps.map((step, index) => {
          const { name, short, icon: Icon } = STEPS[step.key];
          const state = step.done ? 'done' : step.optional ? 'off' : index === at ? 'now' : '';
          const Mark = step.done ? Check : step.optional ? Minus : Icon;
          const content = (
            <>
              <span className="trail-stamp"><Mark size={20} aria-hidden /></span>
              <span className="trail-name">{short}</span>
              <span className="trail-detail">{step.detail && step.key !== 'DEPARTED' ? step.detail : step.optional && !step.done ? 'Não precisa' : ''}</span>
            </>
          );
          const said = `${name}: ${words(step)}${step.warning ? `. ${step.warning}` : ''}`;
          const className = `trail-step ${state} ${step.warning ? 'warn' : ''} ${fresh.has(step.key) ? 'fresh' : ''}`;
          return (
            <li key={step.key}>
              {onSelect
                ? (
                  <button type="button" className={className} aria-label={said} aria-current={step.key === selected ? 'step' : undefined}
                    onClick={() => onSelect(step.key)}>{content}</button>
                )
                : <div className={className} role="img" aria-label={said}>{content}</div>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** A mesma estrada, do tamanho do cartão da lista. */
export function MiniTrail({ steps }: { steps: ShipmentStep[] }) {
  const at = steps.findIndex((step) => step.key === currentStep(steps));
  const ready = steps.filter((step) => step.done).length;
  return (
    <div className="mini-trail" data-guia="embarque-etapas" role="img" aria-label={`${ready} de ${steps.length} etapas prontas`}>
      {steps.map((step, index) => (
        <span key={step.key} className={`${step.done ? 'done' : ''} ${step.warning ? 'warn' : ''}`}>
          {index === at ? <Truck size={18} aria-hidden /> : step.done ? <Check size={13} aria-hidden /> : null}
        </span>
      ))}
    </div>
  );
}
