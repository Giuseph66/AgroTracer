import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { get, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, dateTime, NONE, today } from '../lib/format';
import { useAnimals, useList, usePaddocks } from '../lib/queries';
import { inSupport } from '../lib/support';
import type { Task } from '../lib/types';
import { Badge, Button, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import { Picker, PickerField } from '../ui/picker';
import { DataTable, type Column } from '../ui/table';

const MANAGERS = ['PROD', 'TECN', 'ADMO', 'ADMP'];
/** Quem vê a equipe inteira pode filtrar por pessoa. */
const SEE_ALL = [...MANAGERS, 'AUDI'];
const WORKERS = [...MANAGERS, 'OPER', 'VETE'];

type View = 'open' | 'late' | 'done';
type Person = { id: string; name: string };

const ANYONE = 'Qualquer um';
const where = (task: Task) =>
  [task.paddockName, task.visualTagNumber && `brinco ${task.visualTagNumber}`].filter(Boolean).join(', ') || NONE;

/** Pedidos de trabalho para a equipe. Marcar como feito não registra nada no rebanho. */
export function TasksPage() {
  const { user, hasRole, sees } = useAuth();
  const toast = useToast();
  const client = useQueryClient();
  const seesAll = user.roles.some((role) => SEE_ALL.includes(role));
  const manages = hasRole(...MANAGERS);
  // O suporte arruma cadastro, mas não marca trabalho como feito.
  const marks = hasRole(...WORKERS) && !inSupport(user);
  const [view, setView] = useState<View>('open');
  const [who, setWho] = useState('');
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const [cancelling, setCancelling] = useState<Task | null>(null);

  const filter = who ? `&who=${who}` : '';
  const open = useList<Task[]>(['tasks', 'open', who], `/tasks?status=open${filter}`);
  const done = useList<Task[]>(['tasks', 'done', who], `/tasks?status=done${filter}`);
  const people = useQuery({
    queryKey: ['tasks', 'people'], enabled: seesAll,
    queryFn: async () => (await get<{ data: Person[] }>('/tasks/people')).data,
  }).data;
  const late = open.data?.filter((task) => task.late) ?? [];

  const refresh = () => Promise.all([['tasks'], ['dashboard'], ['alerts']]
    .map((queryKey) => client.invalidateQueries({ queryKey })));
  const mark = useMutation({
    mutationFn: (task: Task) => send('POST', `/tasks/${task.id}/done`, {}),
    onSuccess: () => toast('Tarefa feita'),
    onError: (error) => toast(messageOf(error)),
    onSettled: refresh,
  });

  const columns: Column<Task>[] = [
    { id: 'title', label: 'O que fazer', render: (task) => <strong>{task.title}</strong>, sort: (task) => task.title },
    { id: 'who', label: 'Para quem', render: (task) => task.assignee ?? ANYONE, sort: (task) => task.assignee ?? ANYONE },
    { id: 'where', label: 'Onde', render: where, sort: (task) => (where(task) === NONE ? null : where(task)) },
    {
      id: 'due', label: 'Até quando', sort: (task) => task.dueOn,
      render: (task) => (task.late ? <Badge tone="warn">Atrasada, {date(task.dueOn)}</Badge> : date(task.dueOn)),
    },
    ...(view === 'done' ? [
      { id: 'doneBy', label: 'Quem fez', render: (task: Task) => task.doneBy ?? NONE, sort: (task: Task) => task.doneBy },
      { id: 'doneAt', label: 'Feita em', render: (task: Task) => dateTime(task.doneAt), sort: (task: Task) => task.doneAt },
    ] : marks || manages ? [{
      id: 'actions', label: 'Ações', wide: true,
      render: (task: Task) => (
        <div className="row">
          {marks && (
            <Button small icon={Check} busy={mark.isPending && mark.variables?.id === task.id} onClick={() => mark.mutate(task)}>
              Marcar feito
            </Button>
          )}
          {manages && <Button small variant="quiet" icon={Pencil} onClick={() => setEditing(task)}>Mudar</Button>}
          {manages && <Button small variant="quiet" icon={Trash2} onClick={() => setCancelling(task)}>Cancelar</Button>}
        </div>
      ),
    }] : []),
  ];

  const counted = (label: string, count: number) => (count ? `${label} (${count})` : label);
  return (
    <>
      <PageHead
        title="Tarefas"
        actions={manages ? <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Criar tarefa</Button> : undefined}
      >
        O que a equipe precisa fazer nesta fazenda. Quem está no curral marca como feito no celular.
      </PageHead>
      <div className="stack">
        <Tabs<View>
          value={view} onChange={setView}
          tabs={[
            { id: 'open', label: counted('Abertas', open.data?.length ?? 0) },
            { id: 'late', label: counted('Atrasadas', late.length) },
            { id: 'done', label: 'Feitas' },
          ]}
        />
        <div className="card">
          {seesAll && !!people?.length && (
            <div className="filters">
              <PickerField
                label="Pessoa" value={who} onChange={setWho}
                options={[{ value: '', label: 'Todas' }, ...people.map((one) => ({ value: one.id, label: one.name }))]}
              />
            </div>
          )}
          <Loaded query={view === 'done' ? done : open}>
            {(rows) => {
              const shown = view === 'late' ? rows.filter((task) => task.late) : rows;
              if (shown.length) {
                return <DataTable rows={shown} columns={columns} rowKey={(task) => task.id} noun={['tarefa', 'tarefas']} />;
              }
              if (who) {
                return <Empty title="Nenhuma tarefa com essa pessoa aqui" action={<Button onClick={() => setWho('')}>Ver todas</Button>} />;
              }
              return view === 'done' ? <Empty title="Nenhuma tarefa feita ainda">O que for marcado como feito aparece aqui.</Empty>
                : view === 'late' ? <Empty title="Nada atrasado" />
                  : <Empty title="Nenhuma tarefa aberta">{manages ? 'Crie uma para a equipe ver no celular.' : 'Quando pedirem algo, aparece aqui.'}</Empty>;
            }}
          </Loaded>
        </div>
      </div>
      {editing && (
        <TaskForm
          task={editing === 'new' ? null : editing} people={people ?? []} herd={sees('HERD')}
          onClose={() => setEditing(null)} onSaved={refresh}
        />
      )}
      {cancelling && <CancelTask task={cancelling} onClose={() => setCancelling(null)} onDone={refresh} />}
    </>
  );
}

function TaskForm({ task, people, herd, onClose, onSaved }: {
  task: Task | null;
  people: Person[];
  /** Pasto e animal só para quem vê o rebanho. */
  herd: boolean;
  onClose: () => void;
  onSaved: () => unknown;
}) {
  const { shows } = useAuth();
  const toast = useToast();
  const paddocks = usePaddocks(herd && shows('PADDOCKS')).data ?? [];
  const listing = useAnimals(herd);
  const animals = listing.data ?? [];
  const [title, setTitle] = useState(task?.title ?? '');
  const [dueOn, setDueOn] = useState(task?.dueOn ?? '');
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? '');
  const [paddockId, setPaddockId] = useState(task?.paddockId ?? '');
  const [tag, setTag] = useState(task?.visualTagNumber ?? '');
  const [problem, setProblem] = useState('');

  // A lista já é da fazenda em foco; quem morreu ou saiu não recebe tarefa nova.
  const here = animals.filter((animal) =>
    !animal.lifecycleStatus || animal.lifecycleStatus === 'ACTIVE' || animal.lifecycleStatus === 'QUARANTINED');
  const found = tag ? here.filter((animal) => animal.visualTagNumber?.toLowerCase() === tag.toLowerCase()) : [];
  // Sem mexer no brinco, o animal da tarefa continua o mesmo, mesmo que já tenha saído.
  const animalId = tag === (task?.visualTagNumber ?? '') ? task?.animalId ?? null : found[0]?.animalId ?? null;
  const save = useMutation({
    mutationFn: () => {
      const body = { title, dueOn, assigneeId: assigneeId || null, paddockId: paddockId || null, animalId };
      return task ? send('PATCH', `/tasks/${task.id}`, body) : send('POST', '/tasks', body);
    },
    onSuccess: () => {
      toast(task ? 'Tarefa mudada' : 'Tarefa criada');
      void onSaved();
      onClose();
    },
  });

  const submit = () => {
    if (save.isPending) return;
    const wrong = !title.trim() ? 'Escreva o que fazer.'
      : !dueOn ? 'Escolha até quando.'
        : tag && !animalId && !listing.data
          ? (listing.isPending ? 'Ainda carregando os animais. Tente de novo.' : 'Não deu para conferir o brinco: a lista de animais não carregou.')
          : tag && !animalId ? 'Nenhum animal desta fazenda tem esse brinco.'
          : tag && found.length > 1 ? 'Há mais de um animal com esse brinco. Deixe o brinco vazio e escreva-o em “O que fazer”.' : '';
    setProblem(wrong);
    if (!wrong) save.mutate();
  };

  // Quem já estava na tarefa continua na lista, mesmo que tenha saído da fazenda.
  const choices = [{ value: '', label: 'Qualquer um da fazenda' }, ...people.map((one) => ({ value: one.id, label: one.name }))];
  if (task?.assigneeId && !people.some((one) => one.id === task.assigneeId)) {
    choices.push({ value: task.assigneeId, label: task.assignee ?? 'Outra pessoa' });
  }

  return (
    <Dialog
      title={task ? 'Mudar tarefa' : 'Criar tarefa'}
      onClose={() => { if (!save.isPending) onClose(); }}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose}>Voltar</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>{task ? 'Salvar mudança' : 'Criar tarefa'}</Button>
        </>
      )}
    >
      <div className="form">
        {save.error ? <Notice tone="warn">{messageOf(save.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <Field label="O que fazer">
          <input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
        </Field>
        <div className="field">
          <span>Para quem</span>
          <Picker label="Para quem" value={assigneeId} options={choices} onChange={setAssigneeId} />
        </div>
        <Field label="Até quando">
          <input type="date" value={dueOn} min={task ? undefined : today()} onChange={(event) => setDueOn(event.target.value)} />
        </Field>
        {(paddocks.length > 0 || task?.paddockId) && (
          <div className="field">
            <span>Pasto (se for num pasto)</span>
            <Picker
              label="Pasto" value={paddockId} onChange={setPaddockId}
              options={[{ value: '', label: 'Nenhum' }, ...paddocks.map((paddock) => ({ value: paddock.id, label: paddock.name })),
                ...(task?.paddockId && !paddocks.some((paddock) => paddock.id === task.paddockId)
                  ? [{ value: task.paddockId, label: task.paddockName ?? 'Outro pasto' }] : [])]}
            />
          </div>
        )}
        {herd && (
          <Field label="Brinco do animal (se for de um animal)" hint={tag && found.length === 1 ? (found[0]!.sex === 'F' ? 'Fêmea desta fazenda' : 'Macho desta fazenda') : undefined}>
            <input inputMode="numeric" value={tag} onChange={(event) => setTag(event.target.value.trim())} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function CancelTask({ task, onClose, onDone }: { task: Task; onClose: () => void; onDone: () => unknown }) {
  const toast = useToast();
  const cancel = useMutation({
    mutationFn: () => send('POST', `/tasks/${task.id}/cancel`),
    onSuccess: () => {
      toast('Tarefa cancelada');
      void onDone();
      onClose();
    },
  });
  return (
    <Dialog
      title="Cancelar tarefa"
      onClose={() => { if (!cancel.isPending) onClose(); }}
      footer={(
        <>
          <Button onClick={onClose}>Voltar</Button>
          <Button variant="primary" busy={cancel.isPending} onClick={() => cancel.mutate()}>Cancelar tarefa</Button>
        </>
      )}
    >
      <div className="stack">
        {cancel.error && <Notice tone="warn">{messageOf(cancel.error)}</Notice>}
        <p>“{task.title}” sai da lista de todos. Não dá para desfazer.</p>
      </div>
    </Dialog>
  );
}
