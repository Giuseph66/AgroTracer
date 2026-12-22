/** Liga o ajudante ao resto do site: o que a pessoa pode ver, o passeio em curso e a conversa. */
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { rolesIn } from '../lib/areas';
import { useAuth } from '../lib/auth';
import { useToast } from '../ui/kit';
import type { Page } from '../ui/sidebar';
import { QUESTIONS, type Audience, type Question, type Stop } from './content';
import { useHelpMemory } from './memory';
import { buildIndex, type Index } from './search';
import { findTarget } from './target';
import { Tour } from './tour';
import { moved, TOURS, type Tour as TourPlan } from './tours';
import { Welcome } from './welcome';

/** Não é um passeio, mas também acontece uma vez só. */
export const WELCOME = 'boas-vindas';
/** Dica do campo de busca: algo que esta pessoa faz mesmo. */
export const EXAMPLE: Record<Audience, string> = { farm: 'trocar brinco', driver: 'avisar a fazenda', platform: 'cliente sem senha' };
/** Páginas que todo mundo tem, fora do menu por papel. */
const ALWAYS = ['/perfil', '/ajustes', '/ajuda'];
const FARM = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];

const only = (path: string) => path.split('?')[0]!;
/** A tela de um endereço: cada aba dos Ajustes é uma tela; no resto, o primeiro pedaço. */
export const screenOf = (path: string) =>
  only(path).startsWith('/ajustes/') ? only(path) : `/${only(path).split('/')[1] ?? ''}`;

type Running = { id: string; name?: string; path: string; stops: Stop[]; seen?: string };

type Guide = {
  audience: Audience;
  pages: Page[];
  questions: Question[];
  search: Index;
  tours: TourPlan[];
  memory: ReturnType<typeof useHelpMemory>;
  /** A tela em que a pessoa está, sem o pedaço do item aberto. */
  screen: string;
  canOpen: (path: string) => boolean;
  /** Pode fazer o que a dúvida ensina, segundo a API. */
  allowed: (question: Question) => boolean;
  /** Vai até a tela e aponta o lugar. */
  show: (path: string, stops: Stop[]) => void;
  startTour: (tour: TourPlan) => void;
  touring: boolean;
  /** Conversa aberta, talvez já com uma pergunta escrita. */
  talk: { open: boolean; ask?: Question };
  openTalk: (ask?: Question) => void;
  closeTalk: () => void;
  welcome: boolean;
  setWelcome: (open: boolean) => void;
};

const GuideContext = createContext<Guide | null>(null);

export function useGuide(): Guide {
  const guide = useContext(GuideContext);
  if (!guide) throw new Error('useGuide fora do HelpProvider');
  return guide;
}

export function HelpProvider({ pages, children }: { pages: Page[]; children: ReactNode }) {
  const { user, canRecord, can, hasRole } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const memory = useHelpMemory(user.actorId, !!user.support);
  const [running, setRunning] = useState<Running | null>(null);
  const [talk, setTalk] = useState<{ open: boolean; ask?: Question }>({ open: false });
  const [welcome, setWelcome] = useState(false);
  const turn = useRef(0);

  const platform = user.organizationType === 'FOUNDATION' && !user.support;
  const paths = pages.map((page) => page.path).join(' ');
  const driver = !platform && !paths.split(' ').includes('/rebanho') && hasRole('TRAN');
  const audience: Audience = platform ? 'platform' : driver ? 'driver' : 'farm';

  // As mesmas regras das abas em pages/settings.tsx: aba escondida manda de volta para /ajustes.
  const staff = !platform && hasRole(...FARM);
  const account = (...roles: string[]) => !platform && rolesIn(user.grants, 'ORGANIZATION', 'READ').some((role) => roles.includes(role));
  const tabs = Object.entries({
    aparencia: true, comeco: !user.support, avisos: staff, cocho: staff, embarque: staff || (!platform && hasRole('FRIG')),
    organizacao: account('PROD', 'ADMO', 'ADMP'), suporte: account('PROD', 'ADMO', 'AUDI'),
  }).filter(([, seen]) => seen).map(([id]) => `/ajustes/${id}`).join(' ');
  const canOpen = useCallback((path: string) => {
    const screen = screenOf(path);
    return ALWAYS.includes(screen) || `${paths} ${tabs}`.split(' ').includes(screen);
  }, [paths, tabs]);
  const questions = useMemo(() => QUESTIONS.filter((item) => (item.audience ?? ['farm']).includes(audience)), [audience]);
  const search = useMemo(() => buildIndex(questions), [questions]);
  const tours = useMemo(() => TOURS.filter((tour) => canOpen(tour.path)), [canOpen]);
  const allowed = useCallback((question: Question) => {
    const { need } = question;
    if (!need) return true;
    if (need.record) return canRecord(need.record);
    return need.can ? can(need.can) : hasRole(...need.roles);
  }, [canRecord, can, hasRole]);

  const run = useCallback((next: Omit<Running, 'id'>) => {
    // O endereço antigo redireciona, e o passeio acaba quando o caminho muda.
    const path = moved(next.path);
    setTalk({ open: false });
    setRunning({ ...next, path, id: String(++turn.current) });
    // O lugar já está à vista (a pasta aberta de um embarque): navegar tiraria a pessoa dele.
    const here = path === pathname
      && next.stops.some((stop) => findTarget({ ...stop, on: stop.on.filter((target) => target.startsWith('guia:')) }));
    if (!here) navigate(path);
  }, [navigate, pathname]);

  // Voltar do navegador no meio do passeio: o que ele apontava ficou para trás.
  const arrived = useRef(false);
  useEffect(() => {
    if (!running) arrived.current = false;
    else if (pathname === only(running.path)) arrived.current = true;
    else if (arrived.current) setRunning(null);
  }, [pathname, running]);

  const guide: Guide = {
    audience, pages, questions, search, tours, memory, canOpen, allowed,
    screen: screenOf(pathname),
    show: (path, stops) => run({ path, stops }),
    startTour: (tour) => run({ path: tour.path, stops: tour.stops, name: tour.name, seen: tour.id }),
    touring: !!running,
    talk,
    openTalk: (ask) => setTalk({ open: true, ask }),
    closeTalk: () => setTalk({ open: false }),
    welcome: welcome || (memory.ready && !memory.done.has(WELCOME)),
    setWelcome,
  };

  return (
    <GuideContext.Provider value={guide}>
      {children}
      {guide.welcome && !running && <Welcome />}
      {running && pathname === only(running.path) && (
        <Tour
          key={running.id} name={running.name} stops={running.stops}
          onEnd={(how) => {
            setRunning(null);
            if (how === 'missing') toast('Não achei esse lugar na tela agora. Ele pode depender do seu acesso ou de já haver algum cadastro.');
            // Passeio visto pode ser um passo da lista (certificadora e auditor).
            else if (running.seen && how === 'seen') void memory.finishTour(running.seen).then(() => client.invalidateQueries({ queryKey: ['onboarding'] }));
          }}
        />
      )}
    </GuideContext.Provider>
  );
}
