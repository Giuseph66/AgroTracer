/** Ajuda: perguntar, aprender o começo e rever o passeio de cada tela. */
import { ArrowLeft, Building2, ChevronRight, CircleCheck, Hand, KeyRound, Megaphone, Play, Search, Settings, ShieldCheck, Smartphone, UserRound, Users, X } from 'lucide-react';
import { useDeferredValue, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Answer } from '../help/answer';
import { Character } from '../help/character';
import { TOPICS, type Question, type TopicId } from '../help/content';
import { FirstSteps } from '../help/first-steps';
import { EXAMPLE, useGuide } from '../help/guide';
import { Contact } from '../help/helper';
import { SURE } from '../help/search';
import { moved } from '../help/tours';
import { useAuth } from '../lib/auth';
import { Barn, Calf, Cow, Fence, Needle, Trough, Truck } from '../ui/field-icons';
import { Button, Card, Empty, PageHead } from '../ui/kit';
import type { Page } from '../ui/sidebar';
import './help.css';

const PICTURES: Record<TopicId, Page['icon']> = {
  animais: Cow, pastos: Fence, sanidade: Needle, embarque: Truck, celular: Smartphone, avisos: Megaphone, pessoas: Users,
  entrar: KeyRound, reproducao: Calf, cocho: Trough, provas: ShieldCheck, fazenda: Barn, clientes: Building2,
};

export function HelpPage() {
  const guide = useGuide();
  const { user, hasRole } = useAuth();
  // Quem pede ajuda é a gente do cliente; a plataforma atende e o motorista fala com a fazenda.
  const asks = (user.organizationType !== 'FOUNDATION' || !!user.support)
    && hasRole('OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'FRIG', 'AUDI', 'ADMO', 'ADMP');
  const [params, setParams] = useSearchParams();
  const query = params.get('busca') ?? '';
  const topic = TOPICS.find((item) => item.id === params.get('assunto'));
  const looking = useDeferredValue(query.trim());
  const results = looking ? guide.search(looking) : [];
  const sure = results.filter((item) => item.score >= SURE).slice(0, 8);
  const topics = TOPICS.map((item) => ({ ...item, questions: guide.questions.filter((question) => question.topic === item.id) })).filter((item) => item.questions.length > 0);
  const common = guide.questions.filter((item) => item.common && guide.allowed(item)).slice(0, 10);
  const write = (busca: string) => setParams(busca ? { busca } : {}, { replace: true });
  const below = useRef<HTMLDivElement>(null);

  // O assunto abre no lugar da página: quem tocou lá embaixo precisa ver o começo da lista.
  useEffect(() => { if (topic) below.current?.scrollIntoView({ block: 'start' }); }, [topic]);

  return (
    <div className="help">
      <section className="help-hero">
        <Character pose={query ? 'think' : 'calm'} size={104} />
        <div>
          <PageHead
            title="Ajuda"
            actions={asks ? <Link className="btn" to="/ajuda/pedidos">Falar com o suporte</Link> : undefined}
          >
            O que você quer fazer? Escreva do seu jeito, mesmo com erro.
          </PageHead>
          <form role="search" onSubmit={(event) => event.preventDefault()}>
            <Search size={22} aria-hidden />
            <input type="search" aria-label="Buscar na ajuda" placeholder={`Ex.: ${EXAMPLE[guide.audience]}`} value={query} onChange={(event) => write(event.target.value)} autoComplete="off" />
            {query && <button type="button" aria-label="Limpar a busca" onClick={() => write('')}><X size={20} aria-hidden /></button>}
          </form>
        </div>
      </section>

      <div ref={below} className="help-below">
        {looking ? (
          <Card title={sure.length > 0 ? `Respostas para "${looking}"` : undefined}>
            {sure.length > 0 ? <Questions key={looking} questions={sure.map((item) => item.question)} openFirst /> : (
              <>
                <Empty title={`Não achei resposta para "${looking}"`} action={<Button onClick={() => write('')}>Limpar a busca</Button>}>Tente com menos palavras, como "{EXAMPLE[guide.audience]}".</Empty>
                {results.length > 0 && <><h3>Mais parecidas</h3><Questions questions={results.slice(0, 4).map((item) => item.question)} /></>}
                <Contact />
              </>
            )}
          </Card>
        ) : topic ? (
          <>
            <div><Button icon={ArrowLeft} onClick={() => setParams({})}>Todos os assuntos</Button></div>
            <Card title={topic.name}><Questions key={topic.id} questions={guide.questions.filter((item) => item.topic === topic.id)} /></Card>
          </>
        ) : (
          <>
            <div className="help-columns">
              <FirstSteps />
              <div className="help-side">
                <Card title="Mais perguntadas"><Questions questions={common} /></Card>
                <Card title="O ajudante">
                  <div className="stack">
                    <label className="check">
                      <input type="checkbox" checked={!guide.memory.buttonHidden} onChange={(event) => guide.memory.keep({ buttonHidden: !event.target.checked })} />
                      <div>Mostrar o botão no canto das telas<small>Vale só neste navegador.</small></div>
                    </label>
                    <div><Button icon={Hand} onClick={() => guide.setWelcome(true)}>Rever as boas-vindas</Button></div>
                    <Contact />
                  </div>
                </Card>
              </div>
            </div>
            <section>
              <h2>Por assunto</h2>
              <div className="help-topics">
                {topics.map((item) => {
                  const Picture = PICTURES[item.id];
                  return (
                    <button key={item.id} type="button" onClick={() => setParams({ assunto: item.id })}>
                      <Picture size={34} aria-hidden /><strong>{item.name}</strong><span>{item.about}</span>
                    </button>
                  );
                })}
              </div>
            </section>
            {guide.tours.length > 0 && (
              <section>
                <h2>Passeio pelas telas</h2>
                <p className="soft">Eu abro a tela e mostro o que cada parte faz.</p>
                <div><Button variant="primary" icon={Play} onClick={guide.startFull}>Ver o sistema inteiro</Button></div>
                <div className="help-tours">
                  {guide.tours.map((tour) => {
                    const page = guide.pages.find((item) => moved(item.path) === tour.path);
                    const seen = guide.memory.done.has(tour.id);
                    return (
                      <button key={tour.id} type="button" onClick={() => guide.startTour(tour)}>
                        {page ? <page.icon size={22} aria-hidden /> : tour.path.startsWith('/ajustes') ? <Settings size={22} aria-hidden /> : <UserRound size={22} aria-hidden />}
                        <strong>{page?.label ?? tour.name}</strong>
                        {seen ? <span className="help-seen"><CircleCheck size={18} aria-hidden />Visto</span> : <Play size={18} aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Questions({ questions, openFirst }: { questions: Question[]; openFirst?: boolean }) {
  const { openTalk } = useGuide();
  return (
    <div className="help-questions">
      {questions.map((item, index) => (
        <details key={item.id} open={openFirst && index === 0}>
          <summary><span>{item.ask}</span><ChevronRight size={20} aria-hidden /></summary>
          <Answer question={item} onAsk={openTalk} />
        </details>
      ))}
    </div>
  );
}
