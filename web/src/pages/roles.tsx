import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Copy, Drumstick, Building2, FileBarChart, FileText, LockKeyhole, Megaphone, Pencil, Plus, Trash2, Users, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { PAGES } from '../app';
import { send } from '../lib/api';
import { AREAS, atLeast, isAdmin, isFullAdmin, lower, seesPage, type Area, type Level, type Limits } from '../lib/areas';
import { useAuth } from '../lib/auth';
import { plural } from '../lib/format';
import { useList } from '../lib/queries';
import { roleText, TEMPLATES, type RoleDraft } from '../lib/roles';
import { inSupport } from '../lib/support';
import type { Role } from '../lib/types';
import { Barn, Calf, Cow, Needle, Trough, Truck } from '../ui/field-icons';
import { Button, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import './roles.css';

const ICONS: Record<Area, LucideIcon> = {
  HERD: Cow, HEALTH: Needle, REPRODUCTION: Calf, TROUGH: Trough, SHIPMENTS: Truck, SLAUGHTER: Drumstick,
  NOTICES: Megaphone, DOCUMENTS: FileText, REGISTRY: Barn, REPORTS: FileBarChart, PEOPLE: Users, ORGANIZATION: Building2,
};
const LEVELS: { value: Level; label: string }[] = [
  { value: 'WRITE', label: 'Vê e registra' }, { value: 'READ', label: 'Só vê' }, { value: 'NONE', label: 'Não vê' },
];
const BLANK: RoleDraft = { name: '', description: '', baseRoles: [], limits: {} };

const names = (areas: Record<Area, Level>, level: Level) =>
  AREAS.filter(({ key }) => areas[key] === level).map((area) => area.label.toLowerCase()).join(', ');

type Editing = { role?: Role; draft: RoleDraft };

export function RolesPage() {
  const { user, writes } = useAuth();
  const roles = useList<Role[]>(['roles'], '/admin/roles');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<Role | null>(null);
  const manages = writes('PEOPLE');
  // A API recusa: papel de administração só passa pela mão de quem administra tudo.
  const barred = (codes: string[]) => isAdmin(codes) && (inSupport(user) || !isFullAdmin(user.grants));

  const copy = (role: Role): Editing => ({
    draft: { name: '', description: role.custom ? role.description ?? '' : '', baseRoles: role.baseRoles, limits: role.limits },
  });

  return (
    <>
      <PageHead
        title="Papéis e acessos"
        actions={manages && <Button variant="primary" icon={Plus} data-guia="papeis-novo" disabled={!roles.data} onClick={() => setEditing({ draft: BLANK })}>Criar papel</Button>}
      >
        O papel diz o que cada pessoa vê e registra. Os prontos não mudam; copie um e tire o que não serve.
      </PageHead>
      <Loaded query={roles}>{(list) => {
        const ready = list.filter((role) => role.code && role.code !== 'PUBL' && role.code !== 'ADMP');
        const custom = list.filter((role) => role.custom);
        return (
          <div className="stack">
            <section>
              <h2 className="roles-title">Papéis prontos</h2>
              <div className="roles-grid">
                {ready.map((role) => (
                  <RoleCard key={role.code} role={role} text={roleText(role.code!) ?? role.description}>
                    {manages && !barred(role.baseRoles) && (
                      <Button small icon={Copy} aria-label={`Copiar e ajustar ${role.name}`} onClick={() => setEditing(copy(role))}>Copiar e ajustar</Button>
                    )}
                  </RoleCard>
                ))}
              </div>
            </section>
            <section>
              <h2 className="roles-title">Papéis da fazenda</h2>
              {custom.length === 0 && <p className="soft">{manages ? 'Nenhum criado ainda. Comece por um modelo e ajuste antes de salvar.' : 'Nenhum criado ainda.'}</p>}
              <div className="roles-grid">
                {custom.map((role) => (
                  <RoleCard key={role.id} role={role} text={role.description}>
                    {manages && !barred(role.baseRoles) && (
                      <div className="row role-own">
                        <Button small icon={Pencil} aria-label={`Mudar ${role.name}`} onClick={() => setEditing({
                          role, draft: { name: role.name, description: role.description ?? '', baseRoles: role.baseRoles, limits: role.limits },
                        })}>Mudar</Button>
                        <Button small icon={Copy} aria-label={`Copiar ${role.name}`} onClick={() => setEditing(copy(role))}>Copiar</Button>
                        <Button small variant="quiet" icon={Trash2} aria-label={`Excluir ${role.name}`} onClick={() => setRemoving(role)}>Excluir</Button>
                      </div>
                    )}
                  </RoleCard>
                ))}
                {manages && custom.length === 0 && TEMPLATES.filter((item) => !barred(item.baseRoles)).map((item) => (
                  <button key={item.name} type="button" className="role-template" onClick={() => setEditing({ draft: item })}>
                    <strong>{item.name}</strong>
                    <span>{item.description}</span>
                    <b><Plus size={17} aria-hidden />Usar este modelo</b>
                  </button>
                ))}
              </div>
            </section>
          </div>
        );
      }}</Loaded>
      {editing && roles.data && (
        <RoleDialog
          {...editing}
          ready={roles.data.filter((role) => role.code && role.code !== 'PUBL' && role.code !== 'ADMP')}
          barred={barred}
          onClose={() => setEditing(null)}
        />
      )}
      {removing && <RemoveDialog role={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

function RoleCard({ role, text, children }: { role: Role; text: string | null; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [does, reads, blind] = [names(role.areas, 'WRITE'), names(role.areas, 'READ'), names(role.areas, 'NONE')];
  return (
    <article className="role-card" data-guia="papeis-lista">
      <h3>{role.name}</h3>
      {text && <p>{text}</p>}
      <p className="soft small">
        {role.people > 0
          ? <Link to="/pessoas">{plural(role.people, 'pessoa tem', 'pessoas têm')}</Link>
          : 'Ninguém tem este papel'}
      </p>
      <div className="role-foot">
        <button type="button" className="role-more" data-guia="papeis-areas" aria-expanded={open} onClick={() => setOpen(!open)}>
          O que faz<ChevronDown size={17} aria-hidden />
        </button>
        {children}
      </div>
      {open && (
        <dl>
          {does && <div><dt>Vê e registra</dt><dd>{does}</dd></div>}
          {reads && <div><dt>Só vê</dt><dd>{reads}</dd></div>}
          {blind && <div><dt>Não vê</dt><dd>{blind}</dd></div>}
        </dl>
      )}
    </article>
  );
}

function RoleDialog({ role, draft: start, ready, barred, onClose }: Editing & {
  ready: Role[];
  barred: (codes: string[]) => boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState(start);
  const [invalid, setInvalid] = useState('');
  const { name, description, baseRoles, limits } = draft;
  const change = (patch: Partial<RoleDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const base = ready.filter((item) => baseRoles.includes(item.code!));
  const reach = (area: Area): Level => base.map((item) => item.areas[area])
    .reduce<Level>((best, level) => (atLeast(level, best) ? level : best), 'NONE');
  const level = (area: Area) => lower(limits[area] ?? 'WRITE', reach(area));
  const set = (area: Area, value: Level) => {
    const { [area]: _, ...rest } = limits;
    change({ limits: value === reach(area) ? rest : { ...rest, [area]: value } });
  };
  const pages = PAGES.filter((page) => seesPage(baseRoles.map((code) => ({ role: code, limits })), page));
  const people = role?.people ?? 0;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(), description: description.trim(), baseRoles,
        // Corte guardado de um papel de partida que já saiu não vai junto.
        limits: Object.fromEntries(Object.entries(limits).filter(([area]) => reach(area as Area) !== 'NONE')) as Limits,
      };
      return role ? send('PATCH', `/admin/roles/${role.id}`, body) : send('POST', '/admin/roles', body);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['roles'] });
      void client.invalidateQueries({ queryKey: ['people'] });
      void client.invalidateQueries({ queryKey: ['me'] });
      toast(role ? 'Papel salvo.' : 'Papel criado. Agora dê o papel a alguém em Pessoas.');
      onClose();
    },
  });
  const submit = () => {
    if (save.isPending) return;
    const problem = baseRoles.length === 0 ? 'Marque de que papel este parte.'
      : name.trim().length < 2 ? 'Dê um nome ao papel.'
        : pages.length === 0 ? 'Deixe o papel ver pelo menos uma parte.' : '';
    setInvalid(problem);
    if (!problem) save.mutate();
  };

  const blind = level('HERD') === 'NONE' && (['HEALTH', 'REPRODUCTION', 'TROUGH', 'SHIPMENTS'] as Area[]).some((area) => level(area) === 'WRITE');
  const calf = level('REPRODUCTION') === 'WRITE' && level('HERD') === 'READ';
  const sums = [level('HERD') !== 'NONE' && 'o Painel', level('REPORTS') !== 'NONE' && 'os Relatórios'].filter(Boolean).join(' e ');
  const leaks = sums !== '' && AREAS.some(({ key }) => reach(key) !== 'NONE' && level(key) === 'NONE');
  const lends = isAdmin(baseRoles) && level('PEOPLE') === 'WRITE' && AREAS.some(({ key }) => level(key) !== reach(key));

  return (
    <Dialog
      wide
      title={role ? `Mudar ${role.name}` : 'Criar papel'}
      onClose={onClose}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            {!role ? 'Criar papel' : people > 0 ? `Salvar para ${plural(people, 'pessoa', 'pessoas')}` : 'Salvar papel'}
          </Button>
        </>
      )}
    >
      <div className="form">
        {(invalid || save.error) && <Notice tone="warn">{invalid || messageOf(save.error)}</Notice>}
        {!role && (
          <div role="group" aria-label="Modelos">
            <p className="roles-label">Comece por um modelo, se quiser</p>
            <div className="role-chips">
              {TEMPLATES.filter((item) => !barred(item.baseRoles)).map((item) => (
                <button key={item.name} type="button" aria-pressed={draft === item} onClick={() => setDraft(item)}>{item.name}</button>
              ))}
            </div>
          </div>
        )}
        <div className="form-row">
          <Field label="Nome do papel">
            <input value={name} maxLength={60} placeholder="Ex.: Peão do retiro" onChange={(event) => change({ name: event.target.value })} autoComplete="off" />
          </Field>
          <Field label="Para que serve">
            <input value={description} maxLength={200} onChange={(event) => change({ description: event.target.value })} autoComplete="off" />
          </Field>
        </div>
        <fieldset className="role-base">
          <legend className="roles-label">Parte de</legend>
          <p className="soft small">Pode ser mais de um. O papel novo nunca faz mais do que eles.</p>
          <div className="role-chips">
            {ready.map((item) => (
              <label key={item.code}>
                <input
                  type="checkbox"
                  checked={baseRoles.includes(item.code!)}
                  disabled={barred(item.baseRoles)}
                  onChange={(event) => change({
                    baseRoles: event.target.checked ? [...baseRoles, item.code!] : baseRoles.filter((code) => code !== item.code),
                  })}
                />
                {item.name}
              </label>
            ))}
          </div>
        </fieldset>
        {base.length > 0 && (
          <div>
            <p className="roles-label">O que pode em cada parte</p>
            <div className="role-areas">
              {AREAS.map(({ key, label, covers }) => {
                const Icon = ICONS[key];
                const max = reach(key);
                return (
                  <fieldset key={key} className={max === 'NONE' ? 'locked' : ''}>
                    <legend className="sr-only">{label}</legend>
                    <div className="role-area">
                      <Icon size={22} aria-hidden />
                      <div><strong>{label}</strong><small>{covers}</small></div>
                    </div>
                    {max === 'NONE'
                      ? <p><LockKeyhole size={16} aria-hidden />{base.map((item) => item.name).join(' e ')} não chega aqui.</p>
                      : (
                        <div className="role-levels">
                          {LEVELS.map((option) => (
                            <label key={option.value}>
                              <input
                                type="radio" name={`area-${key}`}
                                disabled={!atLeast(max, option.value)}
                                checked={level(key) === option.value}
                                onChange={() => set(key, option.value)}
                              />
                              {option.label}
                            </label>
                          ))}
                          {max === 'READ' && (
                            <small>{key === 'REPORTS' ? 'Aqui não há o que registrar.' : `${base.map((item) => item.name).join(' e ')} só vê esta parte.`}</small>
                          )}
                        </div>
                      )}
                  </fieldset>
                );
              })}
            </div>
          </div>
        )}
        {blind && <Notice tone="warn">Sem ver os animais, a pessoa não consegue escolher o gado para vacinar, embarcar ou anotar. Deixe Animais e pastos em “Só vê”.</Notice>}
        {calf && <Notice>Para cadastrar o bezerro na hora do parto, a pessoa também precisa registrar em Animais e pastos.</Notice>}
        {leaks && <Notice>Atenção: {sums} {sums === 'o Painel' ? 'mostra' : 'mostram'} números de todas as partes, mesmo das que este papel não vê.</Notice>}
        {lends && <Notice>Quem cuida das pessoas pode dar papéis que ele mesmo não tem, menos o de administrador.</Notice>}
        {base.length > 0 && (
          <section className="role-menu" aria-live="polite">
            <p className="roles-label">Quem tiver este papel vai ver no menu</p>
            {pages.length === 0
              ? <Empty title="Nada">Deixe pelo menos uma parte em “Só vê”.</Empty>
              : <ul>{pages.map((page) => <li key={page.path}><page.icon size={17} aria-hidden />{page.short ?? page.label}</li>)}</ul>}
          </section>
        )}
        {people > 0 && (
          <Notice>
            {plural(people, 'pessoa tem', 'pessoas têm')} este papel. A mudança vale já na próxima ação no site e no celular.
            O que foi registrado antes, mesmo sem internet, continua valendo.
          </Notice>
        )}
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
