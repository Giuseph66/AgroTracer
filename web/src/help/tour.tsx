/** Passeio: aponta um lugar da tela por vez e escurece o resto. */
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '../ui/kit';
import { Character } from './character';
import type { Stop } from './content';
import { findTarget, pageLoading } from './target';
import './tour.css';

const LOOK_EVERY = 100;
/** Página que não abriu até aqui não vai abrir. */
const GIVE_UP = 8000;
/** Tempo para um pedaço atrasado da página aparecer depois que o resto carregou. */
const SETTLE = 900;
const GAP = 16;
const EDGE = 12;

type Box = { x: number; y: number; w: number; h: number };
type Place = { x: number; y: number; arrow: number; side: 'above' | 'below' | 'left' | 'right' | 'sheet' };

/** O pedaço do alvo que cabe na tela, com uma folga em volta. */
function frame(element: HTMLElement): Box {
  const box = element.getBoundingClientRect();
  const left = Math.max(4, box.left - 6);
  const top = Math.max(4, box.top - 6);
  return {
    x: Math.round(left), y: Math.round(top),
    w: Math.round(Math.min(innerWidth - 4, box.right + 6) - left),
    h: Math.round(Math.max(24, Math.min(innerHeight - 4, box.bottom + 6) - top)),
  };
}

const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** Do lado em que couber; no celular o balão vai para a ponta da tela que não cobre o alvo. */
function placeFor(hole: Box, balloon: { w: number; h: number }): Place {
  const [w, h] = [innerWidth, innerHeight];
  if (w <= 640) {
    const above = hole.h < h * 0.45 && hole.y + hole.h / 2 > h * 0.52;
    return { x: EDGE, y: above ? EDGE : h - balloon.h - EDGE, arrow: 0, side: 'sheet' };
  }
  const across = between(hole.x + hole.w / 2 - balloon.w / 2, EDGE, w - balloon.w - EDGE);
  const down = between(hole.y + hole.h / 2 - balloon.h / 2, EDGE, h - balloon.h - EDGE);
  const arrowX = between(hole.x + hole.w / 2 - across, 26, balloon.w - 26);
  const arrowY = between(hole.y + hole.h / 2 - down, 26, balloon.h - 26);
  if (hole.y + hole.h + GAP + balloon.h + EDGE <= h) return { x: across, y: hole.y + hole.h + GAP, arrow: arrowX, side: 'below' };
  if (hole.y - GAP - balloon.h >= EDGE) return { x: across, y: hole.y - GAP - balloon.h, arrow: arrowX, side: 'above' };
  if (hole.x + hole.w + GAP + balloon.w + EDGE <= w) return { x: hole.x + hole.w + GAP, y: down, arrow: arrowY, side: 'right' };
  if (hole.x - GAP - balloon.w >= EDGE) return { x: hole.x - GAP - balloon.w, y: down, arrow: arrowY, side: 'left' };
  // Alvo do tamanho da tela: o balão fica por cima, no pé.
  return { x: across, y: h - balloon.h - EDGE, arrow: 0, side: 'sheet' };
}

export function Tour({ name, stops, more, onEnd }: {
  name?: string;
  /** Há outra tela depois desta. */
  more?: boolean;
  stops: Stop[];
  /** `seen`: foi até o fim. `missing`: nenhum alvo estava na tela. */
  onEnd: (how: 'seen' | 'skipped' | 'missing') => void;
}) {
  const [live, setLive] = useState<Stop[] | null>(null);
  const [step, setStep] = useState(0);
  const [hole, setHole] = useState<Box | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const balloon = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLElement | null>(null);
  const next = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const end = useRef(onEnd);
  end.current = onEnd;

  // A página abre aos poucos: espera carregar e só então conta quantas paradas existem mesmo.
  useEffect(() => {
    const started = Date.now();
    let readyAt = 0;
    const timer = setInterval(() => {
      if (pageLoading() && Date.now() - started < GIVE_UP) return;
      readyAt ||= Date.now();
      const present = stops.filter(findTarget);
      if (present.length < stops.length && Date.now() - readyAt < SETTLE) return;
      clearInterval(timer);
      if (present.length === 0) end.current('missing');
      else setLive(present);
    }, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [stops]);

  const stop = live?.[step];

  const measure = useCallback(() => {
    if (!stop) return;
    // A página pode ter refeito o elemento enquanto a pessoa lia.
    if (!target.current?.isConnected) target.current = findTarget(stop);
    if (!target.current) return;
    const box = frame(target.current);
    setHole((old) => old && old.x === box.x && old.y === box.y && old.w === box.w && old.h === box.h ? old : box);
  }, [stop]);

  useLayoutEffect(() => {
    if (!stop) return;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    target.current = findTarget(stop);
    // No celular o balão ocupa o pé da tela: alvo médio também sobe.
    const tall = (target.current?.getBoundingClientRect().height ?? 0) > innerHeight * (innerWidth <= 640 ? 0.3 : 0.5);
    if (target.current) {
      // Alvo alto encosta no topo, abaixo da barra que gruda; o resto vai para o meio.
      if (tall) window.scrollTo(0, window.scrollY + target.current.getBoundingClientRect().top - 84);
      else target.current.scrollIntoView({ block: 'center' });
    }
    measure();
    const timer = setInterval(measure, 150);
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      clearInterval(timer);
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [stop, measure]);

  useLayoutEffect(() => {
    if (!hole || !balloon.current) return;
    setPlace(placeFor(hole, { w: balloon.current.offsetWidth, h: balloon.current.offsetHeight }));
  }, [hole, step]);

  // Antes de achar o lugar o balão está invisível, e invisível não recebe foco.
  const placed = place !== null;
  useEffect(() => { if (placed) next.current?.focus({ preventScroll: true }); }, [placed, step]);

  if (!live || !stop) return null;
  const last = step === live.length - 1;
  const forward = () => last ? onEnd('seen') : setStep(step + 1);
  const back = () => setStep(Math.max(0, step - 1));
  const pressable = last && !more && !!target.current?.matches('button:not(:disabled), a');

  const press = (event: React.MouseEvent) => {
    if (!hole || !pressable || balloon.current?.contains(event.target as Node)) return;
    const inside = event.clientX >= hole.x && event.clientX <= hole.x + hole.w && event.clientY >= hole.y && event.clientY <= hole.y + hole.h;
    if (!inside) return;
    const pressed = target.current;
    onEnd('seen');
    // O diálogo precisa fechar antes: por baixo dele a página não responde.
    setTimeout(() => pressed?.click());
  };

  // Alvo maior que o espaço: o destaque para antes do balão, para não ficar escondido atrás dele.
  const height = hole && place?.side === 'sheet' && place.y > hole.y ? Math.min(hole.h, place.y - 8 - hole.y) : hole?.h;

  const figure = place && hole ? { x: place.x + 40, y: place.y + 50 } : { x: 0, y: 0 };
  const aim = hole ? (Math.atan2(hole.y + hole.h / 2 - figure.y, hole.x + hole.w / 2 - figure.x) * 180) / Math.PI : 0;

  return (
    <dialog
      ref={dialog} className={`tour ${pressable ? 'pressable' : ''}`} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onEnd('skipped'); }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' && !last) forward();
        else if (event.key === 'ArrowLeft') back();
      }}
      onClick={press}
    >
      {hole && <div className="tour-hole" style={{ transform: `translate(${hole.x}px, ${hole.y}px)`, width: hole.w, height }} />}
      <div
        ref={balloon} className={`tour-balloon ${place?.side ?? ''}`}
        style={place ? { transform: `translate(${place.x}px, ${place.y}px)`, '--arrow': `${place.arrow}px` } as React.CSSProperties : { visibility: 'hidden' }}
      >
        <Character pose="point" aim={aim} size={56} />
        <div className="tour-words" aria-live="polite">
          <h2 id={titleId}>{stop.title}</h2>
          <p>{stop.text}</p>
        </div>
        <button type="button" className="tour-close" aria-label="Fechar o passeio" onClick={() => onEnd('skipped')}><X size={20} aria-hidden /></button>
        <div className="tour-foot">
          {live.length > 1 && (
            <span className="tour-count">
              <span className="sr-only">{name ? `${name}: ` : ''}parada {step + 1} de {live.length}</span>
              {live.map((item, index) => <i key={item.title} className={index === step ? 'on' : index < step ? 'past' : ''} aria-hidden />)}
            </span>
          )}
          {step > 0 && <Button small variant="quiet" icon={ArrowLeft} onClick={back}>Voltar</Button>}
          <button ref={next} type="button" className="btn primary small" onClick={forward}>
            {last && !more ? <Check size={18} aria-hidden /> : null}{!last ? 'Próximo' : more ? 'Próxima tela' : 'Entendi'}{last && !more ? null : <ArrowRight size={18} aria-hidden />}
          </button>
        </div>
      </div>
    </dialog>
  );
}
