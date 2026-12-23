/** Boas-vindas: no máximo três telas, uma vez por pessoa, e já abre o caminho do que ela quer fazer. */
import '../pages/login.css';

import { ArrowLeft, ArrowRight, ChevronRight, Compass } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { useAuth } from '../lib/auth';
import { firstName } from '../lib/text';
import { FarmMap } from '../ui/farm-map';
import { Button } from '../ui/kit';
import type { Page } from '../ui/sidebar';
import { Character } from './character';
import { useGuide, WELCOME } from './guide';
import { STEP_ICONS, useSteps } from './steps';
import { moved } from './tours';
import './welcome.css';

const HELLO = {
  farm: 'Aqui fica tudo da fazenda: os animais, as vacinas, os embarques e quem trabalha com você.',
  driver: 'Aqui ficam as suas viagens, as guias e o caminho até o destino.',
  platform: 'Aqui você cuida dos clientes: cadastra, acompanha e dá suporte.',
};

type Choice = { id: string; title: string; icon: Page['icon']; open: () => void };

export function Welcome() {
  const guide = useGuide();
  const { user } = useAuth();
  const { steps, query, open } = useSteps();
  const [screen, setScreen] = useState(0);
  const [choice, setChoice] = useState<Choice>();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  useEffect(() => { title.current?.focus(); }, [screen]);

  const leave = () => {
    guide.setWelcome(false);
    void guide.memory.finishTour(WELCOME);
  };

  // Conta nova vê o que falta fazer; conta que já roda vê as telas que mais usa.
  const waiting = (steps ?? []).filter((step) => !step.done && !step.optional).slice(0, 3)
    .map((step): Choice => ({ id: step.key, title: step.title, icon: STEP_ICONS[step.key] ?? Compass, open: () => open(step) }));
  const known = guide.pages.flatMap((page) => {
    const tour = guide.tours.find((item) => item.path === moved(page.path));
    return tour ? [{ id: tour.id, title: `Conhecer a tela ${page.label}`, icon: page.icon, open: () => guide.startTour(tour) }] : [];
  });
  const full: Choice = { id: 'sistema', title: 'Conhecer o sistema inteiro', icon: Compass, open: guide.startFull };
  const choices = [...(known.length > 1 ? [full] : []), ...waiting, ...known.slice(0, 3 - waiting.length)];
  const name = firstName(user.name);

  return (
    <dialog ref={dialog} className="welcome" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); leave(); }}>
      <div className="welcome-farm">
        <FarmMap />
        <Character pose={screen === 0 ? 'happy' : screen === 1 ? 'think' : 'point'} aim={62} size={132} />
      </div>
      <div className="welcome-body" key={screen}>
        <h2 id={titleId} ref={title} tabIndex={-1}>
          {screen === 0 ? `Oi, ${name}. Que bom ter você aqui.` : screen === 1 ? 'O que você quer fazer primeiro?' : 'Ficou em dúvida? Me chame.'}
        </h2>
        {screen === 0 && <p>{HELLO[guide.audience]} Eu mostro o caminho, é rápido.</p>}
        {screen === 1 && (query.isPending ? <div className="skeleton" role="status" aria-label="Carregando"><i /><i /><i /></div> : (
          <ul>
            {choices.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => { setChoice(item); setScreen(2); }}>
                  <item.icon size={24} aria-hidden /><span>{item.title}</span><ChevronRight size={20} aria-hidden />
                </button>
              </li>
            ))}
            <li><button type="button" onClick={() => { setChoice(undefined); setScreen(2); }}><Compass size={24} aria-hidden /><span>Só olhar, por minha conta</span><ChevronRight size={20} aria-hidden /></button></li>
          </ul>
        ))}
        {screen === 2 && (
          <>
            <p>Fico no canto da tela. Toque em mim, escreva a dúvida do seu jeito e eu mostro onde fica.</p>
            <p>No menu, a página Ajuda tem todas as perguntas e o passeio de cada tela.</p>
          </>
        )}
      </div>
      <footer>
        <span className="tour-count" aria-hidden>{[0, 1, 2].map((item) => <i key={item} className={item === screen ? 'on' : item < screen ? 'past' : ''} />)}</span>
        <span className="sr-only">Tela {screen + 1} de 3</span>
        {screen === 0 ? <Button variant="quiet" onClick={leave}>Agora não</Button> : <Button variant="quiet" icon={ArrowLeft} onClick={() => setScreen(screen - 1)}>Voltar</Button>}
        {screen === 0 && <button type="button" className="btn primary" onClick={() => setScreen(1)}>Começar<ArrowRight size={18} aria-hidden /></button>}
        {screen === 1 && <Button variant="quiet" onClick={leave}>Pular</Button>}
        {screen === 2 && <Button variant="primary" onClick={() => { leave(); choice?.open(); }}>{choice ? 'Vamos lá' : 'Entrar no sistema'}</Button>}
      </footer>
    </dialog>
  );
}
