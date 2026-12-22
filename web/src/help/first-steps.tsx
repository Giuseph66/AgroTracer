/** Primeiros passos: o que falta para a fazenda começar a rodar no sistema. */
import { ArrowRight, Check, ChevronRight, Eye, X } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router-dom';

import { Button, Card, Loaded, useToast } from '../ui/kit';
import { Character } from './character';
import { useGuide } from './guide';
import { STEP_ICONS, useSteps, type Step } from './steps';
import './first-steps.css';

/** `compact`: para o Painel; some quando tudo está pronto, quando a pessoa esconde ou se a lista não vier. */
export function FirstSteps({ compact }: { compact?: boolean }) {
  return compact ? <Compact /> : <Full />;
}

/** Um brinco por passo, pendurados no arame: o que está pronto fica amarelo. */
function Wire({ steps, next, fresh }: { steps: Step[]; next?: Step; fresh: string[] }) {
  const done = steps.filter((step) => step.done).length;
  return (
    <div className="wire" role="img" aria-label={`${done} de ${steps.length} passos prontos`}>
      {steps.map((step) => (
        <i key={step.key} className={`${step.done ? 'done' : ''} ${fresh.includes(step.key) ? 'fresh' : ''} ${step === next ? 'next' : ''}`}>
          <svg viewBox="0 0 24 30" aria-hidden><path d="M8.5 1.500h7l1.5 5 4 2.200a2 2 0 0 1 1 1.800V25a3.5 3.5 0 0 1-3.5 3.500h-13A3.5 3.5 0 0 1 2 25V10.500a2 2 0 0 1 1-1.800l4-2.200z" /><circle cx="12" cy="6" r="2" />{step.done && <path className="wire-check" d="m7.5 18 3.2 3.2 6-6.4" />}</svg>
        </i>
      ))}
    </div>
  );
}

/** Brincos caindo, uma vez. */
function Falling() {
  return <div className="falling" aria-hidden>{Array.from({ length: 14 }, (_, index) => <i key={index} style={{ left: `${(index * 37 + 6) % 96}%`, '--turn': `${(index * 71) % 360}deg`, animationDelay: `${(index * 53) % 260}ms` } as React.CSSProperties} />)}</div>;
}

function Compact() {
  const guide = useGuide();
  const toast = useToast();
  const titleId = useId();
  const { steps, main, done, next, fresh, justFinished, complete, open } = useSteps();
  if (!steps || guide.memory.checklistHidden || main.length === 0 || (complete && !justFinished)) return null;

  if (complete) {
    return (
      <section className="first-steps party" aria-labelledby={titleId}>
        <Falling />
        <Character pose="happy" size={84} />
        <div className="first-main">
          <h2 id={titleId}>Tudo pronto. A fazenda está rodando.</h2>
          <p>Você fez os {main.length} primeiros passos. Se tiver dúvida, me chame no canto da tela.</p>
        </div>
        <Button onClick={() => guide.memory.hideChecklist(true)}>Fechar</Button>
      </section>
    );
  }

  const latest = main.filter((step) => fresh.includes(step.key)).at(-1);
  const Icon = STEP_ICONS[next!.key] ?? ArrowRight;
  return (
    <section className="first-steps" aria-labelledby={titleId}>
      <header>
        <h2 id={titleId}>Primeiros passos</h2>
        <span>{done} de {main.length} prontos</span>
        <button
          type="button" className="first-hide" aria-label="Esconder os primeiros passos" title="Esconder"
          onClick={() => { guide.memory.hideChecklist(true); toast('Escondido. Os passos continuam na página Ajuda.'); }}
        ><X size={20} aria-hidden /></button>
      </header>
      <Wire steps={main} next={next} fresh={fresh} />
      <div className="first-next">
        <span className="first-icon"><Icon size={26} aria-hidden /></span>
        <div className="first-main">
          {latest && <p className="first-news"><Check size={16} aria-hidden />Pronto: {latest.title.toLowerCase()}</p>}
          <h3>{next!.title}</h3>
          <p>{next!.why}</p>
        </div>
        <div className="first-do">
          <Button variant="primary" icon={Eye} onClick={() => open(next!)}>Mostra para mim</Button>
          <Link className="btn quiet" to="/ajuda">Ver todos</Link>
        </div>
      </div>
    </section>
  );
}

function Full() {
  const { memory } = useGuide();
  const { query, main, extra, done, next, fresh, complete, justFinished, open } = useSteps();
  return (
    <Card title="Primeiros passos" action={main.length > 0 && <span className="soft">{done} de {main.length} prontos</span>}>
      <Loaded query={query}>
        {() => main.length === 0 ? <p className="soft">Não há passos para o seu acesso.</p> : (
          <div className="steps-full">
            {justFinished && <Falling />}
            {complete ? (
              <div className="steps-over"><Character pose="happy" size={56} /><p><strong>Tudo pronto.</strong> {extra.some((step) => !step.done) ? 'O que está embaixo só serve se você usar.' : 'Você já fez tudo que está aqui.'}</p></div>
            ) : <Wire steps={main} next={next} fresh={fresh} />}
            <ol className="steps">{main.map((step) => <Row key={step.key} step={step} next={step === next} fresh={fresh.includes(step.key)} open={open} />)}</ol>
            {extra.length > 0 && (
              <>
                <h3>Se você usar</h3>
                <ul className="steps">{extra.map((step) => <Row key={step.key} step={step} fresh={fresh.includes(step.key)} open={open} />)}</ul>
              </>
            )}
            {!complete && (
              <label className="check">
                <input type="checkbox" checked={!memory.checklistHidden} onChange={(event) => memory.hideChecklist(!event.target.checked)} />
                <span>Mostrar os primeiros passos na tela inicial</span>
              </label>
            )}
          </div>
        )}
      </Loaded>
    </Card>
  );
}

function Row({ step, next, fresh, open }: { step: Step; next?: boolean; fresh: boolean; open: (step: Step) => void }) {
  const Icon = STEP_ICONS[step.key] ?? ArrowRight;
  return (
    <li className={`${step.done ? 'done' : ''} ${fresh ? 'fresh' : ''} ${next ? 'next' : ''}`}>
      <span className="first-icon">{step.done ? <Check size={24} aria-hidden /> : <Icon size={24} aria-hidden />}</span>
      <div>
        <h4>{step.title}</h4>
        {!step.done && <p>{step.why}</p>}
      </div>
      {step.done
        ? <><span className="stamp">Pronto</span><button type="button" className="btn quiet small" aria-label={`Ver de novo: ${step.title}`} onClick={() => open(step)}>Ver<ChevronRight size={18} aria-hidden /></button></>
        : <Button variant={next ? 'primary' : undefined} small icon={Eye} aria-label={`Mostra para mim: ${step.title}`} onClick={() => open(step)}>Mostra para mim</Button>}
    </li>
  );
}
