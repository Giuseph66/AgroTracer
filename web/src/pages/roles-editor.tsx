/**
 * Criar, mudar e tirar acesso em passos curtos (Doc 7 §7): parte de um papel
 * pronto e só tira. Antes de gravar, diz em português o que muda e para quem.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { send } from '../lib/api';
import { AREAS, isAdmin, type Area, type Limits } from '../lib/areas';
import { useAuth } from '../lib/auth';
import { plural } from '../lib/format';
import { asOneRole, changes, changesNothing, cutGrants, draftGrants, keyOf, splitCut, TEMPLATES, type Reach, type RoleDraft } from '../lib/roles';
import type { Role } from '../lib/types';
import { Button, Dialog, Field, messageOf, Notice, useToast } from '../ui/kit';
import type { Member } from './people';
import { AccessView, AREA_ICONS, grantsOfPerson, MenuLine, roleIcon, roleSentence, type Crew } from './roles-view';

export type Start =
  | { kind: 'new' }
  | { kind: 'copy'; base: string[]; limits: Limits }
  | { kind: 'edit'; role: Role }
  | { kind: 'cut'; person: Member };

const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : items[0] ?? '');

/** Nome ainda livre: "Acesso de Ana", "Acesso de Ana 2"… */
function freeName(wanted: string, roles: Role[]) {
  const taken = new Set(roles.map((role) => role.name.toLowerCase()));
  let name = wanted;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted} ${n}`;
  return name;
}

/** Estado inicial de cada porta de entrada. */
function begin(start: Start, crew: Crew): RoleDraft & { role?: Role } {
  if (start.kind === 'new') return { name: '', description: '', baseRoles: [], limits: {} };
  if (start.kind === 'copy') return { name: '', description: '', baseRoles: start.base, limits: start.limits };
  if (start.kind === 'edit') {
    const { role } = start;
    return { name: role.name, description: role.description ?? '', baseRoles: role.baseRoles, limits: role.limits, role };
  }
  const { person } = start;
  const one = asOneRole(grantsOfPerson(person, crew.roles));
  // Cortes diferentes não cabem num papel só: parte do que a pessoa tem hoje.
  if (!one) {
    const baseRoles = [...new Set(grantsOfPerson(person, crew.roles).map((grant) => grant.role))];
    return { name: freeName(`Acesso de ${person.name}`.slice(0, 55), crew.roles), description: '', baseRoles, limits: {} };
  }
  // Papel da fazenda que só esta pessoa tem muda nele mesmo, sem criar outro.
  const own = !person.readyRoles.length && person.customRoleIds.length === 1
    ? crew.roles.find((role) => role.id === person.customRoleIds[0]) : undefined;
  const role = own && crew.people.filter((item) => item.customRoleIds.includes(own.id!)).length === 1 ? own : undefined;
  return {
    // Cabe no limite da API mesmo com nome comprido.
    name: role?.name ?? freeName(`Acesso de ${person.name}`.slice(0, 55), crew.roles),
    description: role?.description ?? '',
    baseRoles: one.baseRoles,
    limits: one.limits,
    role,
  };
}

export function RoleEditor({ start, crew, barred, onClose }: {
  start: Start;
  crew: Crew;
  barred: (codes: string[]) => boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const [initial] = useState(() => begin(start, crew));
  const [draft, setDraft] = useState<RoleDraft>(initial);
  const [step, setStep] = useState(start.kind === 'new' ? 1 : 2);
  const [several, setSeveral] = useState(initial.baseRoles.length > 1);
  const [invalid, setInvalid] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  // Passo novo começa do alto.
  useEffect(() => {
    if (moved.current) top.current?.scrollIntoView({ block: 'start' });
    moved.current = true;
  }, [step]);

  const { name, description, baseRoles, limits } = draft;
  const { role } = initial;
  const person = start.kind === 'cut' ? start.person : null;
  const change = (patch: Partial<RoleDraft>) => { setInvalid(''); setDraft((current) => ({ ...current, ...patch })); };
  const go = (next: number) => { setInvalid(''); setStep(next); };

  const baseNames = crew.ready.filter((item) => baseRoles.includes(item.code!)).map((item) => item.name);
  const someFarms = !!person && crew.limited(person);
  /** Os acessos de hoje, quando os papéis têm cortes diferentes; o que se tirar vale por cima deles. */
  const mixed = person && !asOneRole(grantsOfPerson(person, crew.roles)) ? grantsOfPerson(person, crew.roles) : null;
  const full = crew.access(mixed ?? draftGrants(baseRoles, {}), someFarms);
  const grants = mixed ? cutGrants(mixed, limits) : draftGrants(baseRoles, limits);
  const mine = crew.access(grants, someFarms);
  const reached = AREAS.filter(({ key }) => full[key].reach === 'WRITE' || full[key].reach === 'READ');
  const beyond = AREAS.filter(({ key }) => full[key].reach === 'NONE');
  const offPlan = AREAS.filter(({ key }) => full[key].reach === 'OFF');
  const holders = role ? crew.holders(role) : { active: [], suspended: [] };
  const held = holders.active.length + holders.suspended.length;
  // Ninguém tira de si o cuidado das pessoas (a API recusa).
  const keepsMine = !!(person ? person.id === user.actorId : role && holders.active.some((item) => item.id === user.actorId));

  const highest = (area: Area): Reach => (full[area].reach === 'WRITE' ? 'WRITE' : 'READ');
  const chosen = (area: Area): Reach => (limits[area] === 'NONE' ? 'NONE' : limits[area] === 'READ' ? 'READ' : highest(area));
  const set = (area: Area, value: 'WRITE' | 'READ' | 'NONE') => {
    const { [area]: _, ...rest } = limits;
    change({ limits: value === highest(area) ? rest : { ...rest, [area]: value } });
  };
  const sameCut = AREAS.every(({ key }) => limits[key] === initial.limits[key]);

  /** Quem vai sentir a mudança, pessoa por pessoa. */
  const affected = (person ? [person] : holders.active).map((item) => {
    const before = grantsOfPerson(item, crew.roles);
    // Na retirada o acesso novo toma o lugar de tudo; na edição só troca o papel mudado.
    const after = person ? grants : grantsOfPerson(item, crew.roles.map((other) => (other.id === role!.id ? { ...other, baseRoles, limits } : other)));
    const others = person ? [] : [...item.readyRoles, ...item.customRoleIds]
      .filter((key) => key !== role!.id)
      .map((key) => crew.roles.find((other) => (other.id ?? other.code) === key)?.name ?? key);
    const some = crew.limited(item);
    return { item, diff: changes(crew.access(before, some), crew.access(after, some)), others };
  });

  const warnings = [
    mine.HERD.reach === 'NONE' && (['HEALTH', 'REPRODUCTION', 'TROUGH', 'SHIPMENTS'] as Area[]).some((area) => mine[area].reach === 'WRITE') && {
      warn: true, text: 'Sem ver os animais, a pessoa não consegue escolher o gado para vacinar, embarcar ou anotar. Deixe Animais e pastos em "Só olha".',
    },
    mine.REPRODUCTION.reach === 'WRITE' && mine.HERD.reach === 'READ' && {
      warn: false, text: 'Para cadastrar o bezerro na hora do parto, a pessoa também precisa anotar em Animais e pastos.',
    },
    (mine.HERD.reach !== 'NONE' || mine.REPORTS.reach !== 'NONE') && AREAS.some(({ key }) => limits[key] === 'NONE' && full[key].reach !== 'NONE') && {
      warn: false, text: 'O Painel e os Relatórios mostram números de todas as partes, mesmo das que este papel não vê.',
    },
    isAdmin(baseRoles) && mine.PEOPLE.reach === 'WRITE' && AREAS.some(({ key }) => mine[key].reach !== full[key].reach) && {
      warn: false, text: 'Quem cuida das pessoas pode dar papéis que ele mesmo não tem, menos o de administrador.',
    },
  ].filter((item): item is { warn: boolean; text: string } => !!item);

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: name.trim(), description: description.trim(), baseRoles,
        // Corte guardado de um papel de partida que já saiu não vai junto.
        limits: Object.fromEntries(Object.entries(limits).filter(([area]) => full[area as Area].reach !== 'NONE')) as Limits,
      };
      if (mixed && person) return giveSplit(person, body);
      if (role) return void await send('PATCH', `/admin/roles/${role.id}`, body);
      const made = await send<{ data: Role }>('POST', '/admin/roles', body);
      if (!person) return;
      // Papéis somam: o novo toma o lugar dos antigos, senão nada é tirado.
      try {
        await send('PATCH', `/admin/users/${person.id}`, { roles: [], customRoleIds: [made.data.id] });
      } catch (error) {
        try {
          await send('POST', `/admin/roles/${made.data.id}/archive`);
        } catch {
          throw new Error(`O papel ${body.name} foi criado, mas não foi dado a ${person.name}. ${messageOf(error)}`);
        }
        throw error;
      }
    },
    onSuccess: () => {
      toast(person ? `Pronto. ${person.name} já está com o acesso novo.`
        : role ? 'Papel salvo.' : 'Papel criado. Para dar a alguém, abra a pessoa e toque em Mudar o papel.');
      onClose();
    },
    onSettled: () => {
      for (const key of ['roles', 'people', 'me']) void client.invalidateQueries({ queryKey: [key] });
    },
  });

  /** Um papel reduzido por corte diferente, todos no lugar dos que o corte alcançou. */
  const giveSplit = async (person: Member, body: { name: string; description: string }) => {
    const split = splitCut([...person.readyRoles, ...person.customRoleIds], crew.roles, limits)!;
    const custom = split.kept.filter((key) => crew.roles.some((item) => item.id === key));
    const ready = split.kept.filter((key) => !custom.includes(key));
    const made: string[] = [];
    const names = [...crew.roles];
    try {
      for (const group of split.groups) {
        // Papel da fazenda que só esta pessoa tem muda nele mesmo.
        const own = group.from.length === 1 ? crew.roles.find((item) => item.id && keyOf(item) === group.from[0]) : undefined;
        if (own && crew.people.filter((item) => item.customRoleIds.includes(own.id!)).length === 1) {
          await send('PATCH', `/admin/roles/${own.id}`, { limits: group.limits });
          custom.push(own.id!);
          continue;
        }
        const name = freeName(body.name, names);
        const created = await send<{ data: Role }>('POST', '/admin/roles', { name, description: body.description, baseRoles: group.baseRoles, limits: group.limits });
        names.push(created.data);
        made.push(created.data.id!);
      }
      await send('PATCH', `/admin/users/${person.id}`, { roles: ready, customRoleIds: [...custom, ...made] });
    } catch (error) {
      for (const id of made) await send('POST', `/admin/roles/${id}/archive`).catch(() => {});
      throw error;
    }
  };

  const submit = () => {
    if (save.isPending) return;
    if (step === 1) {
      if (!baseRoles.length) return setInvalid('Escolha um papel para começar.');
      return go(2);
    }
    if (step === 2) {
      if (AREAS.every(({ key }) => mine[key].reach === 'NONE' || mine[key].reach === 'OFF')) return setInvalid('Deixe o papel ver pelo menos uma parte.');
      if (person && sameCut) return setInvalid('Toque em "Só olha" ou "Não vê" no que você quer tirar.');
      return go(3);
    }
    if (name.trim().length < 2) return setInvalid('Dê um nome ao papel.');
    save.mutate();
  };

  const firstStep = start.kind === 'new' ? 1 : 2;
  const title = person ? `Tirar acesso de ${person.name}` : role ? `Mudar ${role.name}` : 'Criar papel';
  const question = step === 1 ? 'Com que papel ele se parece?' : step === 2 ? (person ? `O que ${person.name} não deve ver ou anotar?` : 'O que este papel não deve ver ou anotar?') : 'Confira antes de salvar';
  const action = step === 1 ? 'Escolher o que tirar' : step === 2 ? 'Conferir'
    : person ? 'Salvar o acesso novo'
      : !role ? 'Criar papel' : held > 0 ? `Salvar para ${plural(held, 'pessoa', 'pessoas')}` : 'Salvar papel';

  const pick = (code: string, on: boolean) => change({
    baseRoles: !several ? [code] : on ? [...baseRoles, code] : baseRoles.filter((item) => item !== code),
    limits: {},
  });

  return (
    <Dialog
      wide
      title={title}
      onClose={onClose}
      onSubmit={submit}
      footer={(
        <>
          {step > firstStep ? <Button key="back" onClick={() => go(step - 1)}>Voltar</Button> : <Button key="cancel" onClick={onClose}>Cancelar</Button>}
          <Button key={`step-${step}`} type="submit" variant="primary" busy={save.isPending}>{action}</Button>
        </>
      )}
    >
      <div className="form" ref={top}>
        <div>
          <p className="soft small">Passo {step - firstStep + 1} de {4 - firstStep}</p>
          <h3 className="step-title">{question}</h3>
        </div>
        {(invalid || save.error) && <Notice tone="warn">{invalid || messageOf(save.error)}</Notice>}

        {step === 1 && (
          <>
            <p>O papel novo começa igual a um pronto. No próximo passo você só tira.</p>
            <div className="pick">
              {crew.ready.map((item) => {
                const Figure = roleIcon(item);
                return (
                  <label key={item.code}>
                    <input
                      type={several ? 'checkbox' : 'radio'}
                      name="base"
                      checked={baseRoles.includes(item.code!)}
                      disabled={barred(item.baseRoles)}
                      onChange={(event) => pick(item.code!, event.target.checked)}
                    />
                    <Figure size={26} aria-hidden />
                    <span><strong>{item.name}</strong><small>{roleSentence(item, crew)}</small></span>
                  </label>
                );
              })}
            </div>
            <label className="check">
              <input type="checkbox" checked={several} onChange={(event) => { setSeveral(event.target.checked); change({ baseRoles: baseRoles.slice(0, 1), limits: {} }); }} />
              <div>Juntar mais de um papel<small>Para quem faz o serviço de dois.</small></div>
            </label>
            <div role="group" aria-label="Modelos">
              <p className="roles-label">Ou comece de um exemplo pronto</p>
              <div className="examples">
                {TEMPLATES.filter((item) => !barred(item.baseRoles)).map((item) => (
                  <button key={item.name} type="button" onClick={() => { setDraft(item); setSeveral(item.baseRoles.length > 1); go(2); }}>
                    <strong>{item.name}</strong>
                    <span>{item.description}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <p>
              {mixed ? <>Começa do que {person!.name} tem hoje, somando <strong>{list(person!.roleNames)}</strong>.</> : <>Começa igual a <strong>{list(baseNames)}</strong>.</>}
              {person && role ? ` Só ${person.name} tem este papel.` : ''}
              {person && !role ? ` Só ${person.name} muda.` : ''}
            </p>
            <div className="levels">
              {reached.map(({ key, label, covers }) => {
                const Figure = AREA_ICONS[key];
                const deeds = full[key].deeds.map((deed) => `${deed.text}${deed.onPhone ? ' (só no celular)' : ''}`).join(' · ');
                const locked = keepsMine && key === 'PEOPLE';
                return (
                  <fieldset key={key}>
                    <legend className="sr-only">{label}</legend>
                    <div className="level-what">
                      <Figure size={24} aria-hidden />
                      <div><strong>{label}</strong><small>{deeds || covers}</small></div>
                    </div>
                    <div className="level-pick">
                      {(['WRITE', 'READ', 'NONE'] as const).filter((value) => value !== 'WRITE' || full[key].reach === 'WRITE').map((value) => (
                        <label key={value} className={value.toLowerCase()}>
                          <input type="radio" name={`area-${key}`} checked={chosen(key) === value} disabled={locked && value !== highest(key)} onChange={() => set(key, value)} />
                          {value === 'WRITE' ? 'Anota' : value === 'READ' ? 'Só olha' : 'Não vê'}
                        </label>
                      ))}
                    </div>
                    {locked && <small className="level-note">Você não pode tirar isto de você. Peça a outro administrador.</small>}
                  </fieldset>
                );
              })}
            </div>
            {offPlan.length > 0 && <p className="level-off"><Lock size={16} aria-hidden />Não incluído no plano: {list(offPlan.map((area) => area.label))}.</p>}
            {beyond.length > 0 && <p className="soft small">Já fica escondido de quem começa assim: {list(beyond.map((area) => area.label))}.</p>}
          </>
        )}

        {step === 3 && (
          <>
            <div className="form-row">
              <Field label="Nome do papel" hint="Como aparece em Pessoas.">
                <input value={name} maxLength={60} placeholder="Ex.: Peão do retiro" onChange={(event) => change({ name: event.target.value })} autoComplete="off" />
              </Field>
              <Field label="Para que serve (se quiser)">
                <input value={description} maxLength={200} onChange={(event) => change({ description: event.target.value })} autoComplete="off" />
              </Field>
            </div>
            {(person || held > 0) && (
              <section className="change" aria-label="O que muda">
                <h3>O que muda</h3>
                <ul>
                  {affected.slice(0, 8).map(({ item, diff, others }) => (
                    <li key={item.id}>
                      <strong>{item.name}</strong>
                      {changesNothing(diff) ? <span>Nada muda{others.length ? `, porque também é ${list(others)}` : ''}.</span> : (
                        <>
                          {diff.stopsSeeing.length > 0 && <span>Deixa de ver: {list(diff.stopsSeeing)}.</span>}
                          {diff.stopsDoing.length > 0 && <span>Deixa de fazer: {diff.stopsDoing.join(', ')}.</span>}
                          {diff.startsSeeing.length > 0 && <span>Passa a ver: {list(diff.startsSeeing)}.</span>}
                          {diff.startsDoing.length > 0 && <span>Passa a fazer: {diff.startsDoing.join(', ')}.</span>}
                          {others.length > 0 && <span className="soft">O que vier de {list(others)} continua.</span>}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
                {affected.length > 8 && <p className="soft small">E mais {plural(affected.length - 8, 'pessoa', 'pessoas')}.</p>}
                {!person && holders.suspended.length > 0 && <p className="soft small">Vale também para {plural(holders.suspended.length, 'pessoa suspensa', 'pessoas suspensas')}.</p>}
                <p className="soft small">Vale já na próxima ação, no site e no celular. O que foi registrado antes, mesmo sem internet, continua valendo.</p>
              </section>
            )}
            <p className="roles-label">{person ? `${person.name} vai ficar assim` : 'Quem tiver este papel fica assim'}</p>
            <AccessView access={mine} />
            <MenuLine crew={crew} grants={grants} />
            {warnings.map((item) => <Notice key={item.text} tone={item.warn ? 'warn' : 'info'}>{item.text}</Notice>)}
            {!role && !person && <p className="soft small">Ninguém muda agora. Depois de criar, abra a pessoa e dê o papel.</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}
