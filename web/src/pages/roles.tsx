/**
 * Papéis e acessos responde três perguntas: o que esta pessoa faz (por pessoa),
 * quem mexe nisto (por assunto) e que papéis existem.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Lock, Pencil, Plus, Scissors, Trash2, UserRoundCog } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { send } from '../lib/api';
import { AREAS, isAdmin, isFullAdmin, isOnlyOperator, type Area } from '../lib/areas';
import { useAuth } from '../lib/auth';
import { plural } from '../lib/format';
import { usePageSearch } from '../lib/page-search';
import { useList, useProperties } from '../lib/queries';
import { asOneRole, DEEDS, draftGrants, keyOf, splitCut } from '../lib/roles';
import { inSupport } from '../lib/support';
import type { Role } from '../lib/types';
import { Avatar, Badge, Button, Card, Dialog, Empty, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import { PersonDialog, type Member } from './people';
import { RoleEditor, type Start } from './roles-editor';
import { AccessView, AREA_ICONS, crewOf, grantsOfPerson, MenuLine, roleIcon, roleSentence, type Crew } from './roles-view';
import './roles.css';

type Tab = 'pessoa' | 'assunto' | 'papeis';
const TABS: { id: Tab; label: string }[] = [
  { id: 'pessoa', label: 'Por pessoa' }, { id: 'assunto', label: 'Por assunto' }, { id: 'papeis', label: 'Papéis' },
];

export function RolesPage() {
  const { user, writes } = useAuth();
  const roles = useList<Role[]>(['roles'], '/admin/roles');
  const people = useList<Member[]>(['people'], '/admin/users');
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<Start | null>(null);
  const [changing, setChanging] = useState<Member | null>(null);
  const [sheet, setSheet] = useState<Role | null>(null);
  const [removing, setRemoving] = useState<Role | null>(null);
  const tab = TABS.find((item) => item.id === params.get('aba'))?.id ?? 'pessoa';
  const manages = writes('PEOPLE');
  // A API recusa: papel de administração só passa pela mão de quem administra tudo.
  const barred = (codes: string[]) => isAdmin(codes) && (inSupport(user) || !isFullAdmin(user.grants));
  // Partes que o plano do cliente não inclui. Hoje o sistema não tem planos.
  const offPlan: Area[] = [];
  const crew = roles.data && people.data ? crewOf(roles.data, people.data, offPlan) : null;

  return (
    <>
      <PageHead
        title="Papéis e acessos"
        actions={manages && <Button variant="primary" icon={Plus} data-guia="papeis-novo" disabled={!crew} onClick={() => setEditing({ kind: 'new' })}>Criar papel do meu jeito</Button>}
      >
        Veja o que cada pessoa pode ver e anotar no sistema.{manages && ' E tire o que ela não deve.'}
      </PageHead>
      <div className="roles-tabs" data-guia="papeis-abas">
        <Tabs value={tab} tabs={TABS} onChange={(id) => setParams(id === 'pessoa' ? {} : { aba: id })} />
      </div>
      <Loaded query={roles}>{() => (
        <Loaded query={people}>{() => !crew ? null : tab === 'pessoa' ? (
          <PeopleTab
            crew={crew}
            selected={params.get('pessoa')}
            manages={manages}
            barred={barred}
            onCut={(person) => setEditing({ kind: 'cut', person })}
            onChange={setChanging}
          />
        ) : tab === 'assunto' ? (
          <SubjectTab crew={crew} area={AREAS.find((item) => item.key === params.get('assunto'))?.key ?? 'HERD'} />
        ) : (
          <RolesTab
            crew={crew}
            manages={manages}
            barred={barred}
            onSee={setSheet}
            onEdit={(role) => setEditing({ kind: 'edit', role })}
            onRemove={setRemoving}
          />
        )}</Loaded>
      )}</Loaded>

      {sheet && crew && (
        <RoleSheet
          role={sheet}
          crew={crew}
          can={manages && !barred(sheet.baseRoles)}
          onClose={() => setSheet(null)}
          onStart={(start) => { setSheet(null); setEditing(start); }}
        />
      )}
      {editing && crew && <RoleEditor start={editing} crew={crew} barred={barred} onClose={() => setEditing(null)} />}
      {changing && (
        <PersonDialog
          person={changing}
          self={changing.id === user.actorId}
          roles={roles}
          onClose={() => setChanging(null)}
          onSaved={() => setChanging(null)}
        />
      )}
      {removing && <RemoveDialog role={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

const personText = (person: Member) => `${person.name} ${person.roleNames.join(' ')}`;

function PeopleTab({ crew, selected, manages, barred, onCut, onChange }: {
  crew: Crew;
  selected: string | null;
  manages: boolean;
  barred: (codes: string[]) => boolean;
  onCut: (person: Member) => void;
  onChange: (person: Member) => void;
}) {
  const [, setParams] = useSearchParams();
  const { rows, query, clear } = usePageSearch(crew.people, personText);
  const picked = crew.people.find((person) => person.id === selected);
  const shown = picked ?? rows[0];
  if (!crew.people.length) {
    return <Card><Empty title="Ninguém cadastrado" action={<Link className="btn primary" to="/pessoas">Cadastrar pessoa</Link>}>Cadastre a primeira pessoa para dizer o que ela pode.</Empty></Card>;
  }
  const here = rows.filter((person) => person.status === 'ACTIVE');
  const away = rows.filter((person) => person.status !== 'ACTIVE');
  const line = (person: Member) => (
    <li key={person.id}>
      <button
        type="button"
        aria-current={shown?.id === person.id}
        onClick={() => {
          // No celular a ficha toma o lugar da lista: a busca já cumpriu o papel dela.
          if (window.matchMedia('(max-width: 960px)').matches) clear();
          setParams({ pessoa: person.id });
          window.scrollTo(0, 0);
        }}
      >
        <Avatar name={person.name} size={38} />
        <span><strong>{person.name}</strong><small>{person.roleNames.join(', ')}</small></span>
      </button>
    </li>
  );
  // Quem procura precisa ver a lista, mesmo com uma ficha aberta.
  return (
    <div className={`split${picked && !query ? ' open' : ''}`}>
      <div className="card who" data-guia="papeis-pessoas">
        <h2>Toque num nome</h2>
        {rows.length === 0 ? <Empty title="Nenhum nome com essa busca" action={<Button onClick={clear}>Limpar a busca</Button>}>Procurou por “{query}”.</Empty> : (
          <>
            <ul>{here.map(line)}</ul>
            {away.length > 0 && (
              // Quem não entra fica guardado; a busca e o endereço abrem a gaveta.
              <details className="who-away" open={!!query || (!!picked && picked.status !== 'ACTIVE')}>
                <summary>Suspensas, não entram ({away.length})</summary>
                <ul>{away.map(line)}</ul>
              </details>
            )}
          </>
        )}
      </div>
      {shown && (
        <div className="split-detail">
          <Button small icon={ArrowLeft} className="split-back" onClick={() => setParams({})}>Todas as pessoas</Button>
          <PersonSheet key={shown.id} person={shown} crew={crew} manages={manages} barred={barred} onCut={onCut} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

function PersonSheet({ person, crew, manages, barred, onCut, onChange }: {
  person: Member;
  crew: Crew;
  manages: boolean;
  barred: (codes: string[]) => boolean;
  onCut: (person: Member) => void;
  onChange: (person: Member) => void;
}) {
  const properties = useProperties();
  const grants = grantsOfPerson(person, crew.roles);
  const limited = crew.limited(person);
  const access = crew.access(grants, limited);
  const locked = barred(person.roles);
  // Cortes diferentes também se tiram; só papel da plataforma ou público não se copia.
  const cuttable = !!asOneRole(grants) || !!splitCut([...person.readyRoles, ...person.customRoleIds], crew.roles, {});
  const names = person.propertyIds.map((id) => properties.data?.find((item) => item.id === id)?.name);
  const farms = !limited ? 'Trabalha em todas as fazendas'
    : names.every(Boolean) ? `Só em ${names.join(' e ')}` : `Só em ${plural(names.length, 'fazenda', 'fazendas')}`;
  const driverOnly = person.roles.length > 0 && person.roles.every((role) => role === 'TRAN');

  return (
    <article className="card sheet" data-guia="papeis-acesso">
      <header className="sheet-head">
        <Avatar name={person.name} size={52} />
        <div>
          <h2>{person.name}</h2>
          <p className="sheet-roles">{person.roleNames.map((name) => <Badge key={name} tone="tag">{name}</Badge>)}</p>
          {!driverOnly && <p className="soft small">{farms}</p>}
        </div>
      </header>
      {person.status !== 'ACTIVE' && <Notice tone="warn">Acesso suspenso: hoje não entra. Abaixo, o que teria se voltasse.</Notice>}
      {manages && !locked && (
        <div className="row sheet-actions">
          {cuttable && <Button variant="primary" icon={Scissors} data-guia="papeis-tirar" onClick={() => onCut(person)}>Tirar algum acesso</Button>}
          <Button icon={UserRoundCog} onClick={() => onChange(person)}>Mudar o papel</Button>
        </div>
      )}
      {manages && locked && <p className="soft small"><Lock size={14} aria-hidden /> Só um administrador com acesso completo muda esta conta.</p>}
      {person.roleNames.length > 1 && (
        <p className="soft small">
          Vale a soma dos {person.roleNames.length} papéis.{manages && !locked && !cuttable && ' Para tirar algo, use Mudar o papel.'}
        </p>
      )}
      {driverOnly && <p className="soft small">Só vê as viagens em que é motorista.</p>}
      <AccessView access={access} />
      {isOnlyOperator(grants) && <p className="soft small">No site, o operador só tem as telas do curral. O resto é no celular.</p>}
      <MenuLine crew={crew} grants={grants} someFarms={limited} />
    </article>
  );
}

function SubjectTab({ crew, area }: { crew: Crew; area: Area }) {
  const [, setParams] = useSearchParams();
  const { rows, query, clear } = usePageSearch(crew.people.filter((person) => person.status === 'ACTIVE'), personText);
  const who = rows.map((person) => ({ person, part: crew.access(grantsOfPerson(person, crew.roles), crew.limited(person))[area] }));
  const info = AREAS.find((item) => item.key === area)!;
  const deeds = DEEDS.filter((deed) => deed.area === area);
  const off = crew.offPlan.includes(area);
  const Figure = AREA_ICONS[area];
  const names = (people: Member[]) => (
    <ul className="access-chips">
      {people.map((person) => (
        <li key={person.id}>
          <Link to={`?pessoa=${person.id}`}><Avatar name={person.name} size={28} />{person.name}</Link>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="stack">
      <div className="subjects" role="group" aria-label="Escolha o assunto">
        {AREAS.map(({ key, label }) => {
          const Icon = AREA_ICONS[key];
          return (
            <button key={key} type="button" aria-pressed={key === area} onClick={() => setParams({ aba: 'assunto', assunto: key }, { replace: true })}>
              <Icon size={26} aria-hidden />{label}
            </button>
          );
        })}
      </div>
      <article className="card sheet" aria-live="polite">
        <header className="sheet-head">
          <span className="role-figure"><Figure size={28} aria-hidden /></span>
          <div>
            <h2>Quem mexe em {info.label.toLowerCase()}?</h2>
            <p className="soft small">{info.covers}</p>
          </div>
        </header>
        {off ? <Notice>Esta parte não está incluída no plano. Ninguém vê.</Notice> : rows.length === 0 ? (
          <Empty title="Nenhum nome com essa busca" action={<Button onClick={clear}>Limpar a busca</Button>}>Procurou por “{query}”.</Empty>
        ) : (
          <>
            <div className="access">
              {([['WRITE', 'Anotam e mudam', 'Ninguém anota aqui.'], ['READ', 'Só olham', 'Ninguém só olha.'], ['NONE', 'Não veem', 'Todos veem.']] as const)
                .map(([reach, title, none]) => {
                  const list = who.filter(({ part }) => part.reach === reach).map(({ person }) => person);
                  return (
                    <section key={reach} className={`access-group ${reach.toLowerCase()}`}>
                      <h3>{title}<b>{list.length}</b></h3>
                      {list.length ? names(list) : <p className="access-none">{none}</p>}
                    </section>
                  );
                })}
            </div>
            {deeds.length > 0 && (
              <section className="each">
                <h3>Quem faz cada coisa</h3>
                <dl>
                  {deeds.map((deed) => {
                    const doers = who.flatMap(({ person, part }) => {
                      const done = part.deeds.find((item) => item.text === deed.text);
                      return done ? [`${person.name}${done.onPhone ? ' (no celular)' : ''}`] : [];
                    });
                    return (
                      <div key={deed.text}>
                        <dt>{deed.text}</dt>
                        <dd>{doers.length ? doers.join(', ') : <span className="soft">Ninguém</span>}</dd>
                      </div>
                    );
                  })}
                </dl>
              </section>
            )}
          </>
        )}
      </article>
    </div>
  );
}

/** Os nomes de quem tem o papel, cada um levando ao acesso da pessoa. */
function Holders({ role, crew }: { role: Role; crew: Crew }) {
  const { active, suspended } = crew.holders(role);
  const away = suspended.length > 0 && <span className="soft small">{plural(suspended.length, 'suspensa', 'suspensas')}</span>;
  if (!active.length) return <p className="holders"><span className="soft small">Ninguém usa hoje.</span> {away}</p>;
  return (
    <p className="holders">
      {active.slice(0, 4).map((person) => <Link key={person.id} to={`?pessoa=${person.id}`}><Avatar name={person.name} size={26} />{person.name}</Link>)}
      {active.length > 4 && <span className="soft small">e mais {active.length - 4}</span>}
      {away}
    </p>
  );
}

function RolesTab({ crew, manages, barred, onSee, onEdit, onRemove }: {
  crew: Crew;
  manages: boolean;
  barred: (codes: string[]) => boolean;
  onSee: (role: Role) => void;
  onEdit: (role: Role) => void;
  onRemove: (role: Role) => void;
}) {
  const all = [...crew.roles.filter((role) => role.custom), ...crew.ready];
  const text = useCallback((role: Role) => {
    const { active } = crew.holders(role);
    return `${role.name} ${roleSentence(role, crew)} ${active.map((person) => person.name).join(' ')}`;
  }, [crew]);
  const { rows, query, clear } = usePageSearch(all, text);
  const used = rows.filter((role) => role.custom || Object.values(crew.holders(role)).some((list) => list.length > 0));
  const idle = rows.filter((role) => !used.includes(role));
  const card = (role: Role) => {
    const Figure = roleIcon(role);
    return (
      <article key={keyOf(role)} className="card role-card">
        <header>
          <span className="role-figure"><Figure size={26} aria-hidden /></span>
          <div>
            <h3>{role.name}</h3>
            {role.custom && <Badge>Criado aqui</Badge>}
          </div>
        </header>
        <p>{roleSentence(role, crew)}</p>
        <Holders role={role} crew={crew} />
        <div className="role-foot">
          <Button small aria-label={`Ver o que pode: ${role.name}`} onClick={() => onSee(role)}>Ver o que pode</Button>
          {role.custom && manages && !barred(role.baseRoles) && (
            <>
              <Button small icon={Pencil} aria-label={`Mudar ${role.name}`} onClick={() => onEdit(role)}>Mudar</Button>
              <Button small variant="quiet" icon={Trash2} aria-label={`Excluir ${role.name}`} title="Excluir" onClick={() => onRemove(role)} />
            </>
          )}
        </div>
      </article>
    );
  };

  if (!rows.length) return <Card><Empty title="Nenhum papel com essa busca" action={<Button onClick={clear}>Limpar a busca</Button>}>Procurou por “{query}”.</Empty></Card>;
  return (
    <div className="stack">
      <p className="soft">O papel é o que a pessoa faz na fazenda. Ele diz o que ela vê e anota.</p>
      {used.length > 0 && <div className="roles-grid">{used.map(card)}</div>}
      {idle.length > 0 && (
        <details className="idle" open={!!query}>
          <summary>Papéis prontos que ninguém usa ({idle.length})</summary>
          <div className="roles-grid">{idle.map(card)}</div>
        </details>
      )}
    </div>
  );
}

function RoleSheet({ role, crew, can, onClose, onStart }: {
  role: Role;
  crew: Crew;
  can: boolean;
  onClose: () => void;
  onStart: (start: Start) => void;
}) {
  const grants = draftGrants(role.baseRoles, role.limits);
  return (
    <Dialog
      wide
      title={role.name}
      onClose={onClose}
      footer={(
        <>
          {can ? <Button icon={Copy} onClick={() => onStart({ kind: 'copy', base: role.baseRoles, limits: role.limits })}>Fazer um parecido</Button>
            : <Button onClick={onClose}>Fechar</Button>}
          {can && role.custom && <Button variant="primary" icon={Pencil} onClick={() => onStart({ kind: 'edit', role })}>Mudar este papel</Button>}
        </>
      )}
    >
      <div className="stack">
        <p>{roleSentence(role, crew)}</p>
        <Holders role={role} crew={crew} />
        <AccessView access={crew.access(grants)} />
        <MenuLine crew={crew} grants={grants} />
      </div>
    </Dialog>
  );
}

function RemoveDialog({ role, onClose }: { role: Role; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const remove = useMutation({
    mutationFn: () => send('POST', `/admin/roles/${role.id}/archive`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['roles'] });
      toast('Papel excluído.');
      onClose();
    },
  });
  return (
    <Dialog
      title={`Excluir ${role.name}`}
      onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>Deixar como está</Button>
          <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>Excluir papel</Button>
        </>
      )}
    >
      <div className="stack">
        {remove.error && (
          <Notice tone="warn">{messageOf(remove.error)}. <Link to="/pessoas">Abrir Pessoas</Link></Notice>
        )}
        <p>O papel sai das escolhas. O que já foi registrado por quem teve este papel continua valendo.</p>
      </div>
    </Dialog>
  );
}
