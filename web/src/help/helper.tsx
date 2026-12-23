/** O ajudante no canto da tela: a pessoa pergunta do jeito dela e ele leva até o lugar. */
import { BookOpen, CircleHelp, EyeOff, Send, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { Button, useToast } from '../ui/kit';
import { Answer } from './answer';
import { Character, type Pose } from './character';
import type { Question } from './content';
import { EXAMPLE, screenOf, useGuide } from './guide';
import { SURE } from './search';
import './helper.css';

type Turn = { id: number; asked: string; found?: Question; close: Question[] };

/** As dúvidas da tela aberta; se forem poucas, completa com as mais comuns. */
function useSuggestions(): Question[] {
  const { questions, screen, allowed } = useGuide();
  return useMemo(() => {
    const first = (list: Question[]) => [...list].sort((a, b) => Number(!!b.common) - Number(!!a.common));
    const mine = questions.filter(allowed);
    const here = first(mine.filter((item) => item.go && screenOf(item.go) === screen));
    return [...here, ...first(mine.filter((item) => item.common && !here.includes(item)))].slice(0, 4);
  }, [questions, screen, allowed]);
}

export function Helper() {
  const guide = useGuide();
  const { talk, screen, memory, openTalk } = guide;
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const [turns, setTurns] = useState<Turn[]>([]);

  // Quem fechou a conversa volta para onde estava; quem saiu para um passeio, não.
  useEffect(() => {
    if (wasOpen.current && !talk.open && !guide.touring) button.current?.focus({ preventScroll: true });
    wasOpen.current = talk.open;
  }, [talk.open, guide.touring]);

  return (
    <>
      {!memory.buttonHidden && screen !== '/ajuda' && (
        <button ref={button} type="button" className="helper-fab" aria-label="Ajuda: tirar uma dúvida" title="Tirar uma dúvida" aria-haspopup="dialog" onClick={() => openTalk()}>
          <Character key={screen} size={34} />
        </button>
      )}
      {talk.open && <Panel turns={turns} setTurns={setTurns} />}
    </>
  );
}

function Panel({ turns, setTurns }: { turns: Turn[]; setTurns: React.Dispatch<React.SetStateAction<Turn[]>> }) {
  const guide = useGuide();
  const { talk, closeTalk, search, screen, memory } = guide;
  const { pathname } = useLocation();
  const toast = useToast();
  const suggestions = useSuggestions();
  const [text, setText] = useState('');
  const [mood, setMood] = useState<Pose>('calm');
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const small = useRef(window.matchMedia('(max-width: 640px)').matches);

  useEffect(() => {
    if (!dialog.current || dialog.current.open) return;
    // No celular cobre a tela; no computador a pessoa continua usando a página ao lado.
    if (small.current) dialog.current.showModal();
    else {
      dialog.current.show();
      input.current?.focus();
    }
  }, []);

  const ask = (question: Question, asked = question.ask, close: Question[] = []) => {
    setTurns((current) => [...current, { id: (current.at(-1)?.id ?? 0) + 1, asked, found: question, close }]);
    setText('');
    setMood('happy');
  };
  const near = (question: Question) => !!question.go && screenOf(question.go) === screen;
  const submit = () => {
    const asked = text.trim();
    if (!asked) return;
    const results = search(asked, near);
    const best = results[0];
    if (best && best.score >= SURE) return ask(best.question, asked, results.slice(1, 3).filter((item) => item.score >= SURE).map((item) => item.question));
    setTurns((current) => [...current, { id: (current.at(-1)?.id ?? 0) + 1, asked, close: results.slice(0, 3).map((item) => item.question) }]);
    setText('');
    setMood('think');
  };

  const pending = useRef<Question>();
  useEffect(() => {
    // O modo estrito roda o efeito duas vezes: a mesma pergunta entra uma vez só.
    if (!talk.ask || pending.current === talk.ask) return;
    pending.current = talk.ask;
    ask(talk.ask);
  }, [talk]);

  const last = turns.at(-1)?.id;
  useEffect(() => {
    const box = log.current;
    const turn = box?.querySelector<HTMLElement>('.turn:last-of-type');
    if (box && turn) box.scrollTop = turn.offsetTop - 12;
  }, [last]);
  useEffect(() => {
    if (mood !== 'happy') return;
    const timer = setTimeout(() => setMood('calm'), 1400);
    return () => clearTimeout(timer);
  }, [mood, last]);
  // Trocou de tela no celular: a conversa sai da frente.
  const opened = useRef(pathname);
  useEffect(() => { if (small.current && pathname !== opened.current) closeTalk(); }, [pathname]);

  const typed = text.trim().length > 2 ? search(text, near).filter((item) => item.score >= 0.3).slice(0, 3) : [];
  const chips = typed.length > 0 ? typed.map((item) => item.question) : [];

  return (
    <dialog
      ref={dialog} className="helper" aria-label="Ajuda"
      onCancel={(event) => { event.preventDefault(); closeTalk(); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeTalk(); } }}
    >
      <header>
        <Character pose={text ? 'think' : mood} size={44} />
        <div><h2>Qual é a dúvida?</h2><p>Escreva do seu jeito.</p></div>
        <Link to="/ajuda" className="helper-more" aria-label="Abrir a página de ajuda" title="Página de ajuda" onClick={closeTalk}><CircleHelp size={22} aria-hidden /></Link>
        <button type="button" aria-label="Fechar a ajuda" onClick={closeTalk}><X size={22} aria-hidden /></button>
      </header>
      <div ref={log} className="helper-log" role="log" aria-live="polite" tabIndex={-1}>
        {turns.length === 0 && (
          <>
            <p className="helper-hello">Toque numa pergunta ou escreva a sua. Eu mostro onde fica.</p>
            <div className="helper-chips">
              {suggestions.map((item) => <button key={item.id} type="button" className="ask-chip" onClick={() => ask(item)}>{item.ask}</button>)}
            </div>
          </>
        )}
        {turns.map((turn) => (
          <div key={turn.id} className="turn">
            <p className="turn-me"><span className="sr-only">Você perguntou: </span>{turn.asked}</p>
            <div className="turn-reply">
              {turn.found ? (
                <>
                  {turn.asked !== turn.found.ask && <h3>{turn.found.ask}</h3>}
                  <Answer question={turn.found} onAsk={(question) => ask(question)} />
                  {turn.close.length > 0 && turn.id === last && <Close title="Não era isso?" questions={turn.close} onAsk={ask} />}
                </>
              ) : <NotFound close={turn.close} onAsk={ask} />}
            </div>
          </div>
        ))}
        {turns.length === 0 && (
          <div className="helper-links">
            <Link className="btn quiet small" to="/ajuda" onClick={closeTalk}><BookOpen size={18} aria-hidden />Ver todas as perguntas</Link>
            {!memory.buttonHidden && (
              <Button variant="quiet" small icon={EyeOff} onClick={() => { memory.keep({ buttonHidden: true }); closeTalk(); toast('Botão escondido. A ajuda continua em Ajustes, no botão de interrogação.'); }}>Esconder o botão do canto</Button>
            )}
          </div>
        )}
      </div>
      <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
        {chips.length > 0 && (
          <div className="helper-chips">
            {chips.map((item) => <button key={item.id} type="button" className="ask-chip" onClick={() => ask(item)}>{item.ask}</button>)}
          </div>
        )}
        <div className="helper-write">
          <input ref={input} value={text} onChange={(event) => setText(event.target.value)} aria-label="Sua dúvida" placeholder={`Ex.: ${EXAMPLE[guide.audience]}`} enterKeyHint="send" autoComplete="off" maxLength={140} />
          <button type="submit" className="btn primary" aria-label="Perguntar" disabled={!text.trim()}><Send size={20} aria-hidden /></button>
        </div>
      </form>
    </dialog>
  );
}

function Close({ title, questions, onAsk }: { title: string; questions: Question[]; onAsk: (question: Question) => void }) {
  return (
    <div className="answer-more">
      <span>{title}</span>
      {questions.map((item) => <button key={item.id} type="button" className="ask-chip" onClick={() => onAsk(item)}>{item.ask}</button>)}
    </div>
  );
}

function NotFound({ close, onAsk }: { close: Question[]; onAsk: (question: Question) => void }) {
  const { audience } = useGuide();
  return (
    <div className="answer">
      <p><strong>Não achei uma resposta certa para isso.</strong> {close.length > 0 ? 'Veja se é uma destas, ou tente com menos palavras.' : `Tente com menos palavras, como "${EXAMPLE[audience]}".`}</p>
      {close.length > 0 && <Close title="Mais parecidas" questions={close} onAsk={onAsk} />}
      <Contact />
    </div>
  );
}

/** Nome e telefone de quem administra não aparecem: a API só mostra as pessoas a quem já é administrador. */
export function Contact() {
  const { can } = useAuth();
  const { audience } = useGuide();
  if (audience === 'platform' || can('users.manage')) return null;
  return <p className="soft">Se ainda ficar em dúvida, fale com quem administra a conta da fazenda.</p>;
}
