import './exams.css';

import { ClipboardList, FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { examIn, inPeriod, words, type ExamState } from '../lib/find';
import { date, number, occurredAt, plural, today } from '../lib/format';
import { EXAM_RESULTS, EXAM_TYPES, label } from '../lib/labels';
import { useList } from '../lib/queries';
import { useTerm } from '../lib/settings';
import { useRecord, type Fact } from '../lib/record';
import { DocumentField } from '../ui/documents';
import { Picker } from '../ui/picker';
import { Badge, Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';
import { RecordDialog } from './health';

type Result = 'PENDING' | 'NEGATIVE' | 'POSITIVE' | 'INCONCLUSIVE';

type Exam = {
  eventId: string;
  animalId: string;
  visualTagNumber: string | null;
  lifecycleStatus: string | null;
  quarantined: boolean | null;
  examType: string;
  result: Result;
  collectedOn: string;
  resultOn: string | null;
  daysWaiting: number | null;
  actorName: string;
  resultActorName: string | null;
  lab: string | null;
  documentId: string | null;
  note: string | null;
};

const TONES = { PENDING: 'info', NEGATIVE: 'ok', POSITIVE: 'warn', INCONCLUSIVE: 'tag' } as const;

export function ExamsPage() {
  // A partir daqui vale cobrar o laboratório.
  const longWait = useTerm('alerts.examDays', 15);
  const { canRecord } = useAuth();
  const exams = useList<Exam[]>(['health-exams'], '/health/exams');
  const [params, setParams] = useSearchParams();
  const type = params.get('exame') ?? '';
  const state = (params.get('situacao') ?? '') as ExamState | '';
  const result = params.get('resultado') ?? '';
  const from = params.get('de') ?? '';
  const to = params.get('ate') ?? '';
  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });
  const [collecting, setCollecting] = useState(false);
  const [answering, setAnswering] = useState<Exam | null>(null);
  /** Cópia das coletas esperando no momento de abrir: a lista muda enquanto grava. */
  const [batch, setBatch] = useState<Exam[] | null>(null);
  const [isolating, setIsolating] = useState<string | null>(null);
  // O mais antigo primeiro, como na lista.
  const waiting = (exams.data ?? []).filter((exam) => exam.result === 'PENDING')
    .sort((a, b) => (b.daysWaiting ?? 0) - (a.daysWaiting ?? 0));
  const filtered = !!(type || state || result || from || to);
  const clear = () => setParams({}, { replace: true });
  const action = (exam: Exam) => {
    if (exam.result === 'PENDING') {
      return canRecord('EXAM') && <Button small variant="primary" onClick={() => setAnswering(exam)}>Informar resultado</Button>;
    }
    if (exam.result !== 'POSITIVE') return null;
    if (exam.quarantined) return <Badge tone="warn">Em quarentena</Badge>;
    const here = ['ACTIVE', 'QUARANTINED'].includes(exam.lifecycleStatus ?? '');
    return here && canRecord('QUARANTINE') && <Button small onClick={() => setIsolating(exam.animalId)}>Colocar em quarentena</Button>;
  };
  return (
    <>
      <PageHead
        title="Exames"
        actions={canRecord('EXAM') && (
          <>
            {waiting.length > 1 && <Button icon={ClipboardList} onClick={() => setBatch(waiting)}>Informar vários resultados</Button>}
            <Button variant="primary" icon={FlaskConical} onClick={() => setCollecting(true)}>Registrar coleta</Button>
          </>
        )}
      >
        Coletas feitas, o que ainda espera resultado e o que deu positivo.
      </PageHead>
      <Card flush>
        <div className="filters">
          <Field label="Exame">
            <select value={type} onChange={(event) => setParam('exame', event.target.value)}>
              <option value="">Todos</option>
              {Object.entries(EXAM_TYPES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
          <Field label="Situação">
            <select value={state} onChange={(event) => setParam('situacao', event.target.value)}>
              <option value="">Todas</option>
              <option value="esperando">Esperando resultado</option>
              <option value="demorando">Esperando há {longWait} dias ou mais</option>
              <option value="respondido">Com resultado</option>
            </select>
          </Field>
          <Field label="Resultado">
            <select value={result} onChange={(event) => setParam('resultado', event.target.value)}>
              <option value="">Todos</option>
              {Object.entries(EXAM_RESULTS).filter(([code]) => code !== 'PENDING').map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
          <Field label="Coleta de">
            <input type="date" value={from} max={to || today()} onChange={(event) => setParam('de', event.target.value)} />
          </Field>
          <Field label="Coleta até">
            <input type="date" value={to} min={from || undefined} max={today()} onChange={(event) => setParam('ate', event.target.value)} />
          </Field>
          {filtered && <Button variant="quiet" onClick={clear}>Limpar filtros</Button>}
        </div>
        <Loaded query={exams}>
          {(data) => {
            if (data.length === 0) {
              return (
                <Empty title="Nenhum exame registrado">
                  {canRecord('EXAM')
                    ? 'Toque em Registrar coleta quando tirar a primeira amostra.'
                    : 'Quem registra exame é o técnico ou o veterinário.'}
                </Empty>
              );
            }
            // Quem espera vem primeiro, o mais antigo no topo; o resto do mais novo ao mais antigo.
            const rows = data
              .filter((exam) => (!type || exam.examType === type) && (!result || exam.result === result)
                && examIn(state, exam.daysWaiting, longWait) && inPeriod(exam.collectedOn, from, to))
              .sort((a, b) => (b.daysWaiting ?? -1) - (a.daysWaiting ?? -1));
            const late = rows.filter((exam) => (exam.daysWaiting ?? 0) >= longWait).length;
            const positive = rows.filter((exam) => exam.result === 'POSITIVE').length;
            if (rows.length === 0) {
              return <Empty title="Nenhum exame com estes filtros" action={<Button onClick={clear}>Limpar filtros</Button>} />;
            }
            return (
              <>
                {(late > 0 || positive > 0) && (
                  <div style={{ padding: '12px 20px' }}>
                    <Notice tone="warn">
                      {positive > 0 && `${plural(positive, 'resultado positivo', 'resultados positivos')}. `}
                      {late > 0 && `${plural(late, 'coleta espera', 'coletas esperam')} resultado há ${longWait} dias ou mais.`}
                    </Notice>
                  </div>
                )}
                <DataTable
                  rows={rows}
                  rowKey={(exam) => exam.eventId}
                  noun={['exame', 'exames']}
                  columns={[
                    {
                      id: 'tag',
                      label: 'Brinco',
                      sort: (exam) => exam.visualTagNumber,
                      render: (exam) => (
                        <Link to={`/rebanho/${exam.animalId}`} aria-label={`Abrir ficha do brinco ${exam.visualTagNumber ?? 'sem número'}`}>
                          <EarTag number={exam.visualTagNumber} size={38} />
                        </Link>
                      ),
                    },
                    {
                      id: 'exam',
                      label: 'Exame',
                      sort: (exam) => label(EXAM_TYPES, exam.examType),
                      search: (exam) => words(exam.actorName, exam.resultActorName, date(exam.collectedOn)),
                      render: (exam) => (
                        <>
                          <strong style={{ whiteSpace: 'nowrap' }}>{label(EXAM_TYPES, exam.examType)}</strong>
                          <div className="soft small">{[`Coleta ${date(exam.collectedOn)}`, exam.lab, exam.note].filter(Boolean).join(' · ')}</div>
                          {exam.documentId && <Link className="small" to="/documentos">Tem laudo anexado</Link>}
                        </>
                      ),
                    },
                    {
                      id: 'result',
                      label: 'Situação',
                      sort: (exam) => EXAM_RESULTS[exam.result],
                      render: (exam) => (
                        <>
                          <Badge tone={(exam.daysWaiting ?? 0) >= longWait ? 'warn' : TONES[exam.result]}>{EXAM_RESULTS[exam.result]}</Badge>
                          <div className="soft small">
                            {exam.daysWaiting !== null
                              ? exam.daysWaiting === 0 ? 'Coletado hoje' : `Há ${plural(exam.daysWaiting, 'dia', 'dias')}`
                              : exam.resultOn && `Saiu em ${date(exam.resultOn)}`}
                          </div>
                          {action(exam)}
                        </>
                      ),
                    },
                  ]}
                />
              </>
            );
          }}
        </Loaded>
      </Card>
      {collecting && <RecordDialog kind="EXAM" onClose={() => setCollecting(false)} />}
      {isolating && <RecordDialog kind="QUARANTINE" animalIds={[isolating]} onClose={() => setIsolating(null)} />}
      {batch && <BatchDialog exams={batch} onClose={() => setBatch(null)} />}
      {answering && <ResultDialog exam={answering} onClose={() => setAnswering(null)} />}
    </>
  );
}

function ResultDialog({ exam, onClose }: { exam: Exam; onClose: () => void }) {
  const toast = useToast();
  const record = useRecord();
  const [result, setResult] = useState<Exclude<Result, 'PENDING'> | ''>('');
  const [day, setDay] = useState(today);
  const [note, setNote] = useState('');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const submit = () => {
    setMissing(!result);
    if (!result || record.isPending) return;
    record.mutate({
      eventType: 'EXAM',
      animalId: exam.animalId,
      occurredAt: occurredAt(day),
      payload: {
        examType: exam.examType,
        result,
        resultOf: exam.eventId,
        note: note.trim() || undefined,
        documentId: documentId ?? undefined,
      },
    }, {
      onSuccess: () => {
        toast('Resultado registrado');
        onClose();
      },
    });
  };
  return (
    <Dialog
      title="Informar resultado"
      onClose={() => { if (!record.isPending) onClose(); }}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose} disabled={record.isPending}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>Informar resultado</Button>
        </>
      )}
    >
      <div className="form">
        {record.error && <Notice tone="warn">{messageOf(record.error)}</Notice>}
        {missing && !result && <Notice tone="warn">Escolha o resultado.</Notice>}
        <p>
          {label(EXAM_TYPES, exam.examType)} do brinco <strong>{exam.visualTagNumber ?? 'sem número'}</strong>, coletado em {date(exam.collectedOn)}.
        </p>
        <Choice
          label="Resultado"
          value={result}
          options={(['NEGATIVE', 'POSITIVE', 'INCONCLUSIVE'] as const).map((value) => ({ value, label: EXAM_RESULTS[value] }))}
          onChange={setResult}
        />
        <Field label="Dia do resultado">
          <input type="date" required min={exam.collectedOn} max={today()} value={day} onChange={(event) => setDay(event.target.value)} />
        </Field>
        <Field label="Observação" hint="Se quiser">
          <input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <DocumentField label="Laudo do exame" documentClass="EXAM_REPORT" value={documentId} onChange={setDocumentId} />
      </div>
    </Dialog>
  );
}

type Answer = Exclude<Result, 'PENDING'>;
const ANSWERS = (['NEGATIVE', 'POSITIVE', 'INCONCLUSIVE'] as const).map((value) => ({ value, label: EXAM_RESULTS[value] }));

/**
 * Um laudo costuma trazer muitos animais, quase todos iguais: marca-se o
 * resultado comum e depois se corrige quem saiu diferente. Coleta sem
 * resultado escolhido continua esperando.
 */
function BatchDialog({ exams, onClose }: { exams: Exam[]; onClose: () => void }) {
  const toast = useToast();
  const record = useRecord();
  const [type, setType] = useState('');
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [day, setDay] = useState(today);
  const [note, setNote] = useState('');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  // Sem resposta do servidor, o reenvio tem de ser idêntico.
  const interrupted = record.error instanceof ApiError && (record.error.status === 0 || record.error.status >= 429);

  const types = [...new Set(exams.map((exam) => exam.examType))];
  const left = exams.filter((exam) => !saved.has(exam.eventId));
  const shown = left.filter((exam) => !type || exam.examType === type);
  // Só vale o que está à vista: trocar o exame não leva junto o que ficou escondido.
  const chosen = shown.filter((exam) => answers[exam.eventId]);
  const firstDay = chosen.reduce((latest, exam) => exam.collectedOn > latest ? exam.collectedOn : latest, '');
  const fill = (value: Answer) => setAnswers((current) => ({
    ...current,
    ...Object.fromEntries(shown.filter((exam) => !current[exam.eventId]).map((exam) => [exam.eventId, value])),
  }));

  const submit = () => {
    if (record.isPending) return;
    let facts: Fact | Fact[];
    if (interrupted && record.variables) {
      facts = record.variables;
    } else {
      const missing = chosen.length === 0 ? 'Escolha o resultado de pelo menos uma coleta.'
        : day < firstDay ? `O dia do resultado não pode ser antes da coleta (${date(firstDay)}).`
        : '';
      setProblem(missing);
      if (missing) return;
      facts = chosen.map((exam) => ({
        eventType: 'EXAM',
        animalId: exam.animalId,
        occurredAt: occurredAt(day),
        payload: {
          examType: exam.examType,
          result: answers[exam.eventId],
          resultOf: exam.eventId,
          note: note.trim() || undefined,
          documentId: documentId ?? undefined,
        },
      }));
    }
    const sent = Array.isArray(facts) ? facts : [facts];
    record.mutate(facts, {
      onSuccess: ({ total, refused }) => {
        if (refused.length === 0) {
          toast(plural(total, 'resultado registrado', 'resultados registrados'));
          onClose();
          return;
        }
        const failed = new Set(refused.map((item) => item.fact.payload.resultOf));
        setSaved((current) => new Set([...current, ...sent.map((fact) => fact.payload.resultOf as string).filter((id) => !failed.has(id))]));
        setProblem(`Deu certo em ${number(total - refused.length)} e não deu em ${number(refused.length)}. ${refused[0]!.message} Só as recusadas continuam na lista.`);
      },
    });
  };
  const locked = record.isPending || interrupted;

  return (
    <Dialog
      title="Informar vários resultados"
      wide
      onClose={() => { if (!record.isPending) onClose(); }}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose} disabled={record.isPending}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>
            {chosen.length ? `Informar ${plural(chosen.length, 'resultado', 'resultados')}` : 'Informar resultados'}
          </Button>
        </>
      )}
    >
      <div className="form">
        {record.error && <Notice tone="warn">{messageOf(record.error)}{interrupted && ' Toque de novo para enviar o que faltou: nada entra duas vezes.'}</Notice>}
        {problem && <Notice tone="warn">{problem}</Notice>}
        {/* O que já saiu não se muda enquanto a conexão não responder. */}
        <fieldset disabled={locked} className="exam-batch">
          {types.length > 1 && (
            <div className="field">
              <span>Exame do laudo</span>
              <Picker
                label="Exame do laudo"
                value={type}
                options={[{ value: '', label: 'Todos os exames' }, ...types.map((code) => ({ value: code, label: label(EXAM_TYPES, code) }))]}
                onChange={setType}
              />
            </div>
          )}
          <div className="field">
            <span>Marcar as que faltam como</span>
            <div className="row">
              {ANSWERS.map((answer) => <Button key={answer.value} onClick={() => fill(answer.value)}>{answer.label}</Button>)}
              {chosen.length > 0 && <Button variant="quiet" onClick={() => setAnswers({})}>Desmarcar tudo</Button>}
            </div>
            <small>Depois mude só quem saiu diferente. O que ficar sem marcar continua esperando.</small>
          </div>
          <ul className="exam-list">
            {shown.map((exam) => (
              <li key={exam.eventId}>
                <Choice
                  label={[
                    `Brinco ${exam.visualTagNumber ?? 'sem número'}`, label(EXAM_TYPES, exam.examType),
                    `coleta ${date(exam.collectedOn)}`, exam.lab,
                  ].filter(Boolean).join(' · ')}
                  value={answers[exam.eventId] ?? ''}
                  options={ANSWERS}
                  onChange={(value) => setAnswers((current) => ({ ...current, [exam.eventId]: value }))}
                />
              </li>
            ))}
          </ul>
          <Field label="Dia do resultado">
            <input type="date" required min={firstDay || undefined} max={today()} value={day} onChange={(event) => setDay(event.target.value)} />
          </Field>
          <Field label="Observação" hint="Se quiser. Vale para todos">
            <input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <DocumentField label="Laudo dos exames" documentClass="EXAM_REPORT" value={documentId} onChange={setDocumentId} />
        </fieldset>
      </div>
    </Dialog>
  );
}
