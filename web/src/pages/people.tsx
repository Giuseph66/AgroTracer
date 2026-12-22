import { useQueryClient, useMutation } from '@tanstack/react-query';
import { Copy, KeyRound, Printer, UserPlus } from 'lucide-react';
import { useRef, useState } from 'react';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime } from '../lib/format';
import { useList } from '../lib/queries';
import type { Person, Role } from '../lib/types';
import { Badge, Button, Card, Choice, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';

type Code = { code: string; expiresAt: string };
type Issued = { person: Person; code?: Code; error?: string };

export function PeoplePage() {
  const { user } = useAuth();
  const people = useList<Person[]>(['people'], '/admin/users');
  const roles = useList<Role[]>(['roles'], '/admin/roles');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Person | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const request = useRef(0);

  // O código é uma credencial: vive só neste estado, nunca no cache de consultas.
  // O pedido parte do clique, porque cada pedido cancela o código anterior.
  const generate = async (person: Person) => {
    const current = ++request.current;
    setIssued({ person });
    try {
      const result = await send<{ data: Code }>('POST', `/admin/users/${person.id}/pairing-code`);
      if (current === request.current) setIssued({ person, code: result.data });
    } catch (error) {
      if (current === request.current) setIssued({ person, error: messageOf(error) });
    }
  };
  const closeCode = () => {
    request.current++;
    setIssued(null);
  };

  const roleName = (code: string) => roles.data?.find((role) => role.code === code)?.name ?? code;

  return (
    <>
      <div className="people-content">
        <PageHead
          title="Pessoas"
          actions={<Button variant="primary" icon={UserPlus} onClick={() => setCreating(true)}>Cadastrar pessoa</Button>}
        >
          Quem usa o celular no campo não precisa de e-mail nem senha, só de um código.
        </PageHead>
        <Card flush>
          <Loaded query={people}>{(rows) => rows.length === 0
            ? <Empty title="Ninguém cadastrado">Cadastre a primeira pessoa que vai registrar no campo.</Empty>
            : (
              <DataTable
                rows={rows}
                rowKey={(person) => person.id}
                noun={['pessoa', 'pessoas']}
                columns={[
                  { id: 'name', label: 'Nome', sort: (person) => person.name, render: (person) => <strong>{person.name}</strong> },
                  { id: 'roles', label: 'Papéis', render: (person) => person.roles.map(roleName).join(', ') || '—' },
                  { id: 'access', label: 'Como entra', sort: (person) => person.email ?? '', render: (person) => person.email ?? 'Código no celular' },
                  {
                    id: 'status',
                    label: 'Situação',
                    sort: (person) => person.status,
                    render: (person) => person.status === 'ACTIVE' ? <Badge tone="ok">Ativa</Badge> : <Badge tone="warn">Suspensa</Badge>,
                  },
                  {
                    id: 'actions',
                    label: 'Ações',
                    render: (person) => (
                      <div className="row">
                        {person.status === 'ACTIVE' && (
                          <Button small variant="primary" icon={KeyRound} onClick={() => void generate(person)}>Gerar código do celular</Button>
                        )}
                        <Button small onClick={() => setEditing(person)}>Mudar acesso</Button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </Loaded>
        </Card>
      </div>

      {creating && (
        <PersonDialog
          roles={roles}
          onClose={() => setCreating(false)}
          onSaved={(person) => {
            setCreating(false);
            if (!person.email) void generate(person);
          }}
        />
      )}
      {editing && (
        <PersonDialog
          person={editing}
          self={editing.id === user.actorId}
          roles={roles}
          onClose={() => setEditing(null)}
          onSaved={() => setEditing(null)}
        />
      )}
      {issued && <CodeDialog issued={issued} onClose={closeCode} onRetry={() => void generate(issued.person)} />}
    </>
  );
}

function PersonDialog({ person, self, roles, onClose, onSaved }: {
  person?: Person;
  self?: boolean;
  roles: ReturnType<typeof useList<Role[]>>;
  onClose: () => void;
  onSaved: (person: Person) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(person?.name ?? '');
  const [use, setUse] = useState<'phone' | 'site'>('phone');
  const [email, setEmail] = useState(person?.email ?? '');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<Person['status']>(person?.status ?? 'ACTIVE');
  const [chosen, setChosen] = useState<string[]>(person?.roles ?? ['OPER']);
  const [invalid, setInvalid] = useState('');

  const site = person ? email.trim() !== '' || password !== '' : use === 'site';
  // Papel fora da lista (só outro administrador da plataforma vê) seria perdido ao salvar.
  const locked = !!roles.data && chosen.some((code) => !roles.data.some((role) => role.code === code));

  const save = useMutation({
    mutationFn: async () => {
      if (!person) {
        const body = { name: name.trim(), roles: chosen, ...(site ? { email: email.trim(), password } : {}) };
        return (await send<{ data: Person }>('POST', '/admin/users', body)).data;
      }
      const sameRoles = chosen.length === person.roles.length && chosen.every((code) => person.roles.includes(code));
      const body = {
        ...(name.trim() !== person.name ? { name: name.trim() } : {}),
        ...(email.trim() && email.trim() !== person.email ? { email: email.trim() } : {}),
        ...(password ? { password } : {}),
        ...(status !== person.status ? { status } : {}),
        ...(sameRoles ? {} : { roles: chosen }),
      };
      if (Object.keys(body).length === 0) return person;
      return (await send<{ data: Person }>('PATCH', `/admin/users/${person.id}`, body)).data;
    },
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: ['people'] });
      toast(person ? 'Acesso salvo.' : 'Pessoa cadastrada.');
      onSaved(saved);
    },
  });

  const submit = () => {
    if (save.isPending) return;
    let problem = '';
    if (name.trim().length < 2) problem = 'Escreva o nome.';
    else if (chosen.length === 0) problem = 'Marque pelo menos um papel.';
    else if (site && !email.trim()) problem = 'Escreva o e-mail.';
    else if (password && password.length < 8) problem = 'A senha precisa de 8 letras ou números, no mínimo.';
    else if (site && !person?.email && !password) problem = 'Crie uma senha para o site.';
    setInvalid(problem);
    if (!problem) save.mutate();
  };

  const title = person ? `Mudar acesso de ${person.name}` : 'Cadastrar pessoa';
  const action = person ? 'Salvar acesso' : 'Cadastrar pessoa';

  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!roles.data}>{action}</Button>
        </>
      )}
    >
      <div className="form">
        {(invalid || save.error) && <Notice tone="warn">{invalid || messageOf(save.error)}</Notice>}
        <Field label="Nome">
          <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
        </Field>
        {!person && (
          <Choice
            label="Vai usar"
            value={use}
            onChange={setUse}
            options={[{ value: 'phone', label: 'Só o celular' }, { value: 'site', label: 'Celular e site' }]}
          />
        )}
        {person && !person.email && (
          <p className="soft small">Hoje entra com código no celular. Para entrar também no site, preencha e-mail e senha.</p>
        )}
        {(person || use === 'site') && (
          <div className="form-row">
            <Field label="E-mail">
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" />
            </Field>
            <Field label={person?.email ? 'Nova senha' : 'Senha'} hint={person?.email ? 'Deixe vazio para manter a atual.' : 'No mínimo 8.'}>
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
            </Field>
          </div>
        )}
        <Loaded query={roles}>{(list) => (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }} disabled={locked}>
            <legend style={{ fontWeight: 600, fontSize: 'calc(14px * var(--fs))', padding: 0 }}>Papéis</legend>
            {list.map((role) => (
              <label key={role.code} className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(role.code)}
                  onChange={(event) => setChosen(event.target.checked ? [...chosen, role.code] : chosen.filter((code) => code !== role.code))}
                />
                <div>{role.name}<small>{role.description}</small></div>
              </label>
            ))}
          </fieldset>
        )}</Loaded>
        {locked && <p className="soft small">Só um administrador da plataforma muda os papéis desta pessoa.</p>}
        {person && !self && (
          <>
            <Choice
              label="Situação"
              value={status}
              onChange={setStatus}
              options={[{ value: 'ACTIVE', label: 'Pode entrar' }, { value: 'SUSPENDED', label: 'Suspensa' }]}
            />
            <p className="soft small">Quem está suspenso é barrado já na próxima ação, no celular e no site. Dá para reativar depois.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}

const PRINT = `@media print {
  .people-content, .side, .topbar, .toasts { display: none !important; }
  dialog::backdrop { display: none; }
  dialog[open] { position: static; max-height: none; box-shadow: none; margin: 0 auto; }
  dialog .dialog-head button, dialog .dialog-foot { display: none; }
}`;

function CodeDialog({ issued, onClose, onRetry }: { issued: Issued; onClose: () => void; onRetry: () => void }) {
  const { person, code, error } = issued;
  const [copied, setCopied] = useState('');
  const grouped = code ? `${code.code.slice(0, 4)} ${code.code.slice(4)}` : '';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code!.code);
      setCopied('Código copiado.');
    } catch {
      setCopied('Não deu para copiar. Anote os números.');
    }
  };

  return (
    <Dialog
      title={`Código de ${person.name}`}
      onClose={onClose}
      footer={code && (
        <>
          <Button icon={Copy} onClick={() => void copy()}>Copiar</Button>
          <Button icon={Printer} onClick={() => window.print()}>Imprimir</Button>
          <Button variant="primary" onClick={onClose}>Fechar código</Button>
        </>
      )}
    >
      <style>{PRINT}</style>
      {error && (
        <div className="stack">
          <Notice tone="warn">{error}</Notice>
          <div className="row"><Button onClick={onRetry}>Tentar de novo</Button></div>
        </div>
      )}
      {!code && !error && <p className="soft" role="status">Gerando o código…</p>}
      {code && (
        <div className="stack">
          <p style={{ font: '400 clamp(36px, 12vw, 64px)/1.2 var(--display)', textAlign: 'center', whiteSpace: 'nowrap' }}>{grouped}</p>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>Abra o Soberano no celular.</li>
            <li>Digite os 8 números.</li>
          </ol>
          <Notice>
            Vale uma vez só, até {dateTime(code.expiresAt)}. Gerar outro código cancela este.
            Entregue apenas a {person.name}.
          </Notice>
          {copied && <p className="soft small" role="status">{copied}</p>}
        </div>
      )}
    </Dialog>
  );
}
