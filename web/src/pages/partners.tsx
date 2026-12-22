import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, plural, today } from '../lib/format';
import { PARTNER_KINDS } from '../lib/labels';
import { usePartners } from '../lib/queries';
import { useTerm } from '../lib/settings';
import type { Partner } from '../lib/types';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import './partners.css';

/* ---------------- peças usadas também pela página Frota ---------------- */

export const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
export type Situation = 'active' | 'inactive' | 'all';

export const useCanEdit = () => useAuth().hasRole('PROD', 'TECN', 'ADMO');

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const matches = (search: string, ...values: (string | null)[]) =>
  plain(values.filter(Boolean).join(' ')).includes(plain(search.trim()));
export const inSituation = (situation: Situation, active: boolean) =>
  situation === 'all' || active === (situation === 'active');

/** Vencido, vencendo dentro do prazo ou em dia. Datas são dias puros AAAA-MM-DD. */
export function expiry(value: string | null | undefined, days: number): 'late' | 'soon' | 'fine' | null {
  if (!value) return null;
  const now = today();
  if (value < now) return 'late';
  const limit = new Date(`${now}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + days);
  return value <= limit.toISOString().slice(0, 10) ? 'soon' : 'fine';
}

export function Expiry({ label, value }: { label: string; value: string | null | undefined }) {
  const state = expiry(value, useTerm('alerts.documentDays', 30));
  if (!state) return null;
  if (state === 'fine') return <p className="small soft">{label}: vale até {date(value)}</p>;
  return (
    <p>
      <Badge tone={state === 'late' ? 'warn' : 'tag'}>
        {label} {state === 'late' ? 'venceu em' : 'vence em'} {date(value)}
      </Badge>
    </p>
  );
}

export function Phone({ value }: { value: string | null }) {
  if (!value) return null;
  const digits = value.replace(/[^\d+]/g, '');
  return <p>{digits ? <a href={`tel:${digits}`}>{value}</a> : value}</p>;
}

export function AnttHint() {
  return (
    <p className="soft small">
      Confira o RNTRC na{' '}
      <a href="https://consultapublica.antt.gov.br" target="_blank" rel="noreferrer">consulta pública da ANTT</a>.
      A conferência é feita lá. O Soberano não consulta.
    </p>
  );
}

type Body = Record<string, string | number | boolean | null>;

/** Grava um cadastro. Na alteração manda só o que mudou. */
export function useSaveRegistry(name: 'partners' | 'vehicles' | 'drivers', done: (body: Body) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, body }: { id?: string; body: Body }) => {
      await send(id ? 'PATCH' : 'POST', `/registry/${name}${id ? `/${id}` : ''}`, body);
      return body;
    },
    onSuccess: async (body) => {
      // Veículo e motorista mostram o nome da transportadora: atualiza os três.
      await Promise.all(['partners', 'vehicles', 'drivers'].map((key) => client.invalidateQueries({ queryKey: [key] })));
      done(body);
    },
  });
}

export const changes = (before: Body, after: Body): Body =>
  Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== before[key]));

export function ActiveButton({ name, id, active }: { name: 'partners' | 'vehicles' | 'drivers'; id: string; active: boolean }) {
  const toast = useToast();
  const save = useSaveRegistry(name, () => toast(active ? 'Cadastro desativado.' : 'Cadastro reativado.'));
  return (
    <>
      <Button small busy={save.isPending} onClick={() => save.mutate({ id, body: { active: !active } })}>
        {active ? 'Desativar' : 'Reativar'}
      </Button>
      {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
    </>
  );
}

export function FormDialog({ title, action, busy, error, onClose, onSubmit, children }: {
  title: string;
  action: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => { if (!busy) onSubmit(); }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={busy}>{action}</Button>
        </>
      )}
    >
      <div className="form">
        {error && <Notice tone="warn">{error}</Notice>}
        {children}
      </div>
    </Dialog>
  );
}

export function SituationFilter({ value, onChange }: { value: Situation; onChange: (value: Situation) => void }) {
  return (
    <Field label="Situação">
      <select value={value} onChange={(event) => onChange(event.target.value as Situation)}>
        <option value="active">Ativos</option>
        <option value="inactive">Desativados</option>
        <option value="all">Todos</option>
      </select>
    </Field>
  );
}

/* ------------------------------ parceiros ------------------------------ */

const cnpjText = (value: string) =>
  value.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');

export function PartnersPage() {
  const partners = usePartners(true);
  const canEdit = useCanEdit();
  const [editing, setEditing] = useState<Partner | 'new' | null>(null);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [situation, setSituation] = useState<Situation>('active');
  const add = canEdit && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Cadastrar parceiro</Button>;

  return (
    <>
      <PageHead title="Parceiros" actions={add}>
        Frigoríficos, transportadoras, leilões e fazendas de fora com quem você negocia.
      </PageHead>
      <Card flush>
        <Loaded query={partners}>{(all) => {
          if (all.length === 0) {
            return (
              <Empty title="Nenhum parceiro cadastrado">
                {canEdit ? 'Cadastre o primeiro para escolher o destino e a transportadora no embarque.' : 'Peça ao responsável pela fazenda para cadastrar.'}
              </Empty>
            );
          }
          const rows = all.filter((row) =>
            (!kind || row.kind === kind) && inSituation(situation, row.active) &&
            matches(search, row.name, row.municipality, row.cnpj, row.cnpj && cnpjText(row.cnpj), row.phone));
          return (
            <>
              <div className="filters">
                <Field label="Procurar" className="grow">
                  <input type="search" placeholder="Nome, cidade ou CNPJ" value={search} onChange={(event) => setSearch(event.target.value)} />
                </Field>
                <Field label="Tipo">
                  <select value={kind} onChange={(event) => setKind(event.target.value)}>
                    <option value="">Todos os tipos</option>
                    {Object.entries(PARTNER_KINDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </Field>
                <SituationFilter value={situation} onChange={setSituation} />
              </div>
              {rows.length === 0
                ? <Empty title="Nada com esses filtros">Mude a busca, o tipo ou a situação.</Empty>
                : (
                  <div className="reg-grid">
                    {rows.map((row) => (
                      <article key={row.id} className="reg-card">
                        <h2>{row.name}</h2>
                        <div className="row">
                          <Badge tone="info">{PARTNER_KINDS[row.kind] ?? row.kind}</Badge>
                          {!row.active && <Badge tone="warn">Desativado</Badge>}
                        </div>
                        {(row.municipality || row.uf) && <p>{[row.municipality, row.uf].filter(Boolean).join(', ')}</p>}
                        <Phone value={row.phone} />
                        {row.cnpj && <p className="small">CNPJ <span className="mono">{cnpjText(row.cnpj)}</span></p>}
                        {row.inspectionCode && <p className="small">Inspeção: <span className="mono">{row.inspectionCode}</span></p>}
                        {row.rntrc && <p className="small">RNTRC <span className="mono">{row.rntrc}</span></p>}
                        <Expiry label="RNTRC" value={row.rntrcValidUntil} />
                        {row.lat !== null && row.lon !== null && (
                          <p className="small soft">Local: <span className="mono">{Number(row.lat)}, {Number(row.lon)}</span></p>
                        )}
                        {row.notes && <p className="small soft">{row.notes}</p>}
                        <p className="small soft">{plural(row.shipmentCount, 'embarque', 'embarques')}</p>
                        {canEdit && (
                          <div className="row reg-actions">
                            <Button small icon={Pencil} onClick={() => setEditing(row)}>Editar</Button>
                            <ActiveButton name="partners" id={row.id} active={row.active} />
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
            </>
          );
        }}</Loaded>
      </Card>
      {editing && <PartnerDialog partner={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function partnerForm(partner?: Partner) {
  return {
    kind: partner?.kind ?? '',
    name: partner?.name ?? '',
    cnpj: partner?.cnpj ? cnpjText(partner.cnpj) : '',
    municipality: partner?.municipality ?? '',
    uf: partner?.uf ?? '',
    phone: partner?.phone ?? '',
    inspectionCode: partner?.inspectionCode ?? '',
    rntrc: partner?.rntrc ?? '',
    rntrcValidUntil: partner?.rntrcValidUntil ?? '',
    lat: partner?.lat != null ? String(Number(partner.lat)) : '',
    lon: partner?.lon != null ? String(Number(partner.lon)) : '',
    notes: partner?.notes ?? '',
  };
}

const coordinate = (value: string) => value.trim() ? Number(value.trim().replace(',', '.')) : null;

function partnerBody(form: ReturnType<typeof partnerForm>): Body {
  const carrier = form.kind === 'CARRIER';
  const text = (value: string) => value.trim() || null;
  return {
    kind: form.kind,
    name: form.name.trim(),
    cnpj: text(form.cnpj.replace(/[.\-/\s]/g, '').toUpperCase()),
    municipality: text(form.municipality),
    uf: text(form.uf),
    phone: text(form.phone),
    // O que não vale para o tipo escolhido é apagado.
    inspectionCode: form.kind === 'SLAUGHTERHOUSE' ? text(form.inspectionCode) : null,
    rntrc: carrier ? text(form.rntrc) : null,
    rntrcValidUntil: carrier ? text(form.rntrcValidUntil) : null,
    lat: coordinate(form.lat),
    lon: coordinate(form.lon),
    notes: text(form.notes),
  };
}

function PartnerDialog({ partner, onClose }: { partner?: Partner; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(() => partnerForm(partner));
  const [invalid, setInvalid] = useState('');
  const save = useSaveRegistry('partners', () => {
    toast(partner ? 'Parceiro salvo.' : 'Parceiro cadastrado.');
    onClose();
  });
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = () => {
    const body = partnerBody(form);
    let problem = '';
    if (!form.kind) problem = 'Escolha o tipo.';
    else if (form.name.trim().length < 2) problem = 'Escreva o nome.';
    else if (Number.isNaN(body.lat) || Number.isNaN(body.lon)) problem = 'Latitude e longitude são números, como -17,8812.';
    else if ((body.lat === null) !== (body.lon === null)) problem = 'Preencha latitude e longitude juntas, ou deixe as duas vazias.';
    setInvalid(problem);
    if (!problem) save.mutate({ id: partner?.id, body: partner ? changes(partnerBody(partnerForm(partner)), body) : body });
  };

  return (
    <FormDialog
      title={partner ? `Editar ${partner.name}` : 'Cadastrar parceiro'}
      action={partner ? 'Salvar parceiro' : 'Cadastrar parceiro'}
      busy={save.isPending}
      error={invalid || (save.error ? messageOf(save.error) : '')}
      onClose={onClose}
      onSubmit={submit}
    >
      <Field label="Tipo">
        <select value={form.kind} onChange={set('kind')}>
          <option value="">Escolha</option>
          {Object.entries(PARTNER_KINDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </Field>
      <Field label="Nome">
        <input value={form.name} onChange={set('name')} maxLength={120} autoComplete="off" />
      </Field>
      <div className="form-row">
        <Field label="CNPJ" hint="Se tiver.">
          <input value={form.cnpj} onChange={set('cnpj')} maxLength={20} autoComplete="off" />
        </Field>
        <Field label="Telefone">
          <input type="tel" value={form.phone} onChange={set('phone')} maxLength={30} autoComplete="off" />
        </Field>
      </div>
      <div className="form-row">
        <Field label="Cidade">
          <input value={form.municipality} onChange={set('municipality')} maxLength={80} />
        </Field>
        <Field label="Estado">
          <select value={form.uf} onChange={set('uf')}>
            <option value="">Não informar</option>
            {UFS.map((uf) => <option key={uf}>{uf}</option>)}
          </select>
        </Field>
      </div>
      {form.kind === 'SLAUGHTERHOUSE' && (
        <Field label="Registro de inspeção" hint="Número do SIF, SIE ou SIM.">
          <input value={form.inspectionCode} onChange={set('inspectionCode')} maxLength={30} autoComplete="off" />
        </Field>
      )}
      {form.kind === 'CARRIER' && (
        <>
          <div className="form-row">
            <Field label="RNTRC" hint="Registro na ANTT.">
              <input value={form.rntrc} onChange={set('rntrc')} maxLength={20} autoComplete="off" />
            </Field>
            <Field label="RNTRC vale até">
              <input type="date" value={form.rntrcValidUntil} onChange={set('rntrcValidUntil')} />
            </Field>
          </div>
          <AnttHint />
        </>
      )}
      <div className="form-row">
        <Field label="Latitude" hint="Se souber o ponto no mapa.">
          <input value={form.lat} onChange={set('lat')} autoComplete="off" />
        </Field>
        <Field label="Longitude">
          <input value={form.lon} onChange={set('lon')} autoComplete="off" />
        </Field>
      </div>
      <Field label="Observação">
        <textarea value={form.notes} onChange={set('notes')} maxLength={500} />
      </Field>
    </FormDialog>
  );
}
