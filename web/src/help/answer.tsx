/** A resposta de uma dúvida, igual na conversa e na página de ajuda. */
import { ArrowRight, Eye, Square, UserRound, Volume2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { Button } from '../ui/kit';
import { whoCan, type Question } from './content';
import { useGuide } from './guide';
import { useSpeech } from './speech';
import './answer.css';

export function Answer({ question, onAsk, onLeave }: {
  question: Question;
  onAsk: (question: Question) => void;
  /** Chamado antes de levar a pessoa para outra tela. */
  onLeave?: () => void;
}) {
  const guide = useGuide();
  const navigate = useNavigate();
  const mine = guide.allowed(question);
  const steps = mine ? question.steps ?? [] : [];
  const others = mine ? '' : `Quem faz isso: ${whoCan(question.need!.roles)}.`;
  const voice = useSpeech([question.answer, others, ...steps.map((step, index) => `${index + 1}. ${step}`)].join(' '));
  const reach = question.go && guide.canOpen(question.go) ? question.go : undefined;
  const pointed = mine && question.show && (reach ?? (question.go ? undefined : guide.screen));
  const related = (question.related ?? []).flatMap((id) => guide.questions.filter((item) => item.id === id)).slice(0, 3);
  return (
    <div className="answer">
      <p>{question.answer}</p>
      {others && <p className="answer-who"><UserRound size={18} aria-hidden /><span>{others}</span></p>}
      {steps.length > 0 && <ol>{steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
      <div className="answer-do">
        {pointed && <Button variant="primary" small icon={Eye} onClick={() => { onLeave?.(); guide.show(pointed, question.show!); }}>Mostra na tela</Button>}
        {mine && reach && reach !== guide.screen && (
          <Button variant={pointed ? undefined : 'primary'} small icon={ArrowRight} onClick={() => { onLeave?.(); navigate(reach); }}>Me leva lá</Button>
        )}
        {voice.can && (
          <Button variant="quiet" small icon={voice.speaking ? Square : Volume2} aria-pressed={voice.speaking} onClick={voice.toggle}>{voice.speaking ? 'Parar' : 'Ouvir'}</Button>
        )}
      </div>
      {related.length > 0 && (
        <div className="answer-more">
          <span>Veja também</span>
          {related.map((item) => <button key={item.id} type="button" className="ask-chip" onClick={() => onAsk(item)}>{item.ask}</button>)}
        </div>
      )}
    </div>
  );
}
