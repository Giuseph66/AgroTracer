import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';

import { send } from '../lib/api';
import { date, dateTime, plural, today } from '../lib/format';
import { useList } from '../lib/queries';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';

type Item = {
  id: string; title: string; body: string; endsOn: string | null;
  createdAt: string; createdBy: string; withdrawnAt: string | null; live: boolean; closed: number;
};

const KEY = ['platform', 'announcements'];

export function AnnouncementsPage() {
  const query = useList<Item[]>(KEY, '/platform/announcements');
  const client = useQueryClient();
  const toast = useToast();
  const [writing, setWriting] = useState(false);
  const withdraw = useMutation({
    mutationFn: (id: string) => send('POST', `/platform/announcements/${id}/withdraw`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: KEY });
      toast('Comunicado tirado do ar');
    },
  });
  return (
    <>
      <PageHead title="Comunicados" actions={<Button variant="primary" icon={Plus} onClick={() => setWriting(true)}>Escrever comunicado</Button>}>
        Aparece numa faixa no site de todos os clientes, até a pessoa fechar.
      </PageHead>
      {withdraw.error && <Notice tone="warn">{messageOf(withdraw.error)}</Notice>}
      <Card flush>
        <Loaded query={query}>{(rows) => rows.length === 0
          ? <Empty title="Nenhum comunicado ainda">Escreva o primeiro para avisar todos os clientes.</Empty>
          : (
            <DataTable
              rows={rows}
              rowKey={(row) => row.id}
              noun={['comunicado', 'comunicados']}
              columns={[
                { id: 'title', label: 'Comunicado', sort: (row) => row.title, search: (row) => `${row.title} ${row.body}`, render: (row) => <strong>{row.title}</strong> },
                { id: 'body', label: 'Texto', wide: true, render: (row) => <div className="break" style={{ minWidth: '16em' }}>{row.body}</div> },
                { id: 'created', label: 'Publicado', sort: (row) => row.createdAt, render: (row) => <>{dateTime(row.createdAt)}<div className="soft small">{row.createdBy}</div></> },
                {
                  id: 'status',
                  label: 'Situação',
                  render: (row) => (
                    <div className="row">
                      {row.live
                        ? <Badge tone="ok">{row.endsOn ? `No ar até ${date(row.endsOn)}` : 'No ar'}</Badge>
                        : <Badge>{row.withdrawnAt ? 'Tirado do ar' : 'Encerrado'}</Badge>}
                      <span className="soft small">{plural(row.closed, 'pessoa fechou', 'pessoas fecharam')}</span>
                    </div>
                  ),
                },
                {
                  id: 'actions',
                  label: 'Ações',
                  render: (row) => row.live
                    ? <Button small busy={withdraw.isPending && withdraw.variables === row.id} onClick={() => { if (window.confirm(`Tirar do ar "${row.title}"?`)) withdraw.mutate(row.id); }}>Tirar do ar</Button>
                    : null,
                },
              ]}
            />
          )}
        </Loaded>
      </Card>
      {writing && <Write onClose={() => setWriting(false)} />}
    </>
  );
}

function Write({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ title: '', body: '', endsOn: '' });
  const publish = useMutation({
    mutationFn: () => send('POST', '/platform/announcements', form),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: KEY });
      toast('Comunicado publicado');
      onClose();
    },
  });
  return (
    <Dialog
      title="Escrever comunicado"
      onClose={onClose}
      onSubmit={() => { if (!publish.isPending) publish.mutate(); }}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" busy={publish.isPending}>Publicar comunicado</Button>
      </>}
    >
      <div className="form">
        {publish.error && <Notice tone="warn">{messageOf(publish.error)}</Notice>}
        <Field label="Título">
          <input required minLength={2} maxLength={80} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
        </Field>
        <Field label="Texto" hint="Frase curta, até 500 letras">
          <textarea required minLength={2} maxLength={500} rows={4} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} />
        </Field>
        <Field label="Aparece até" hint="Em branco: até você tirar do ar">
          <input type="date" min={today()} value={form.endsOn} onChange={(event) => setForm({ ...form, endsOn: event.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}
