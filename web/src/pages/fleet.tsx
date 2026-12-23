import './fleet.css';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Merge, Pencil, Plus, Smartphone } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { get, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { VEHICLE_KINDS } from '../lib/labels';
import { plural, phoneText } from '../lib/format';
import { plate, words } from '../lib/find';
import { usePageSearch, useSearchBox } from '../lib/page-search';
import { useDrivers, usePartners, useVehicles } from '../lib/queries';
import { useTerm } from '../lib/settings';
import { inSupport } from '../lib/support';
import { similarName } from '../lib/similar';
import { PickerField } from '../ui/picker';
import type { Driver, Vehicle } from '../lib/types';
import {
  driverCounts, LinkPersonDialog, LinkRecordDialog, missingInFleet, useDriverAccess, type DriverPerson,
} from '../ui/driver-link';
import { Badge, Button, Card, Choice, Empty, Field, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import {
  ActiveButton, AnttHint, changes, Expiry, expiry, FormDialog, inSituation, Phone, SituationFilter,
  useCanEdit, useSaveRegistry, type Situation,
} from './partners';

const LICENSES = ['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE'];
type Tab = 'veiculos' | 'motoristas';
/** Motorista ligado a quem entra no sistema. */
type LinkedDriver = Driver & {
  userId: string | null; userName: string | null;
  userStatus: 'ACTIVE' | 'SUSPENDED' | null; userDrives: boolean;
};


export function FleetPage() {
  const term = useTerm('alerts.documentDays', 30);
  const warns = (value: string | null | undefined) => ['late', 'soon'].includes(expiry(value, term) ?? '');
  const { allows } = useAuth();
  const canEdit = useCanEdit() && allows('FLEET');
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('aba') === 'motoristas' ? 'motoristas' : 'veiculos';
  const vehicles = useVehicles(true);
  const drivers = useDrivers(true);
  // Sem os parceiros a frota continua na tela, avisando que não deu para ver as transportadoras.
  const carriers = usePartners(true);
  const partners = carriers.data ?? [];
  const [vehicle, setVehicle] = useState<Vehicle | 'new' | null>(null);
  const [driver, setDriver] = useState<LinkedDriver | 'new' | null>(null);
  const { setQuery } = useSearchBox();
  const [situation, setSituation] = useState<Situation>('active');
  const { user, can } = useAuth();
  // O código abre o aplicativo como o motorista: o suporte não gera.
  const givesAccess = can('users.manage') && !inSupport(user);
  const people = useQuery({
    queryKey: ['people'],
    enabled: can('users.manage'),
    queryFn: async () => (await get<{ data: DriverPerson[] }>('/admin/users')).data,
  });
  const { give, dialogs } = useDriverAccess(people.data);
  const [linking, setLinking] = useState<LinkedDriver | null>(null);
  const [merging, setMerging] = useState<LinkedDriver | null>(null);
  const [recording, setRecording] = useState<DriverPerson | null>(null);
  const manages = can('users.manage');
  const missing = people.data?.filter(missingInFleet) ?? [];
  const free = (drivers.data as LinkedDriver[] | undefined)?.filter((item) => item.active && !item.userId) ?? [];
  const toast = useToast();
  const unlink = useSaveRegistry('drivers', () => {
    void people.refetch();
    toast('Motorista desligado da pessoa.');
  });
  const carrierRntrc = (id: string | null) => partners.find((partner) => partner.id === id)?.rntrcValidUntil;

  const filters = (
    <div className="filters">
      <SituationFilter value={situation} onChange={setSituation} />
    </div>
  );

  return (
    <>
      <PageHead
        title="Frota"
        actions={canEdit && (tab === 'veiculos'
          ? <Button variant="primary" icon={Plus} data-guia="frota-cadastrar" onClick={() => setVehicle('new')}>Cadastrar veículo</Button>
          : <Button variant="primary" icon={Plus} data-guia="frota-cadastrar" onClick={() => setDriver('new')}>Cadastrar motorista</Button>)}
      >
        Caminhões e motoristas que levam o gado.
      </PageHead>
      <div className="reg-tabs" data-guia="frota-abas">
        <Tabs<Tab>
          value={tab}
          onChange={(next) => {
            setQuery('');
            setParams(next === 'veiculos' ? {} : { aba: next }, { replace: true });
          }}
          tabs={[{ id: 'veiculos', label: 'Veículos' }, { id: 'motoristas', label: 'Motoristas' }]}
        />
      </div>
      {carriers.isError && !carriers.data && (
        <div style={{ marginBottom: 14 }}>
          <Notice tone="warn">Não deu para carregar as transportadoras. Os avisos de RNTRC delas não aparecem.</Notice>
        </div>
      )}
      <Card flush>
        {tab === 'veiculos' ? (
          <Loaded query={vehicles}>{(all) => {
            if (all.length === 0) {
              return <Empty title="Nenhum veículo cadastrado">{canEdit ? 'Cadastre o primeiro pela placa.' : 'Peça ao responsável pela fazenda para cadastrar.'}</Empty>;
            }
            const late = all.filter((row) => row.active && (warns(row.licenseValidUntil) || warns(carrierRntrc(row.carrierPartnerId)))).length;
            return (
              <>
                {filters}
                <Warnings count={late} />
                <Found rows={all.filter((row) => inSituation(situation, row.active))} text={vehicleText}>{(rows) => (
                  <div className="reg-grid">
                    {rows.map((row) => (
                      <article key={row.id} className="reg-card">
                        <h2 className="mono">{row.plate}</h2>
                        <div className="row">
                          <Badge tone="info">{VEHICLE_KINDS[row.kind] ?? row.kind}</Badge>
                          <Trip shipmentId={row.openShipmentId} active={row.active} />
                        </div>
                        {row.description && <p>{row.description}</p>}
                        {row.capacityHead !== null && <p>Leva {plural(row.capacityHead, 'cabeça', 'cabeças')}</p>}
                        <p className="small soft">{row.carrierName ? `Transportadora: ${row.carrierName}` : 'Sem transportadora'}</p>
                        <Expiry label="Licenciamento" value={row.licenseValidUntil} />
                        <Expiry label="RNTRC da transportadora" value={carrierRntrc(row.carrierPartnerId)} />
                        {row.notes && <p className="small soft">{row.notes}</p>}
                        {canEdit && (
                          <div className="row reg-actions">
                            <Button small icon={Pencil} onClick={() => setVehicle(row)}>Editar</Button>
                            <ActiveButton name="vehicles" id={row.id} active={row.active} />
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}</Found>
              </>
            );
          }}</Loaded>
        ) : (
          <Loaded query={drivers}>{(all) => {
            if (all.length === 0) {
              return <Empty title="Nenhum motorista cadastrado">{canEdit ? 'Cadastre quem dirige os embarques.' : 'Peça ao responsável pela fazenda para cadastrar.'}</Empty>;
            }
            const late = all.filter((row) => row.active && (warns(row.licenseValidUntil) || warns(row.rntrcValidUntil) || warns(carrierRntrc(row.carrierPartnerId)))).length;
            return (
              <>
                {filters}
                <Warnings count={late} />
                <p className="soft small fleet-count">
                  {driverCounts(all.filter((row) => row.active).length, (all as LinkedDriver[]).filter((row) => row.active && row.userId).length)}
                </p>
                {unlink.error && <div className="fleet-count"><Notice tone="warn">{messageOf(unlink.error)}</Notice></div>}
                {missing.length > 0 && (
                  <div className="fleet-count stack">
                    <Notice tone="warn">
                      {missing.length === 1 ? '1 pessoa tem o papel Transportador e não está' : `${missing.length} pessoas têm o papel Transportador e não estão`} na frota.
                    </Notice>
                    <div className="row">
                      {missing.map((person) => (
                        <Button key={person.id} small icon={Plus} onClick={() => setRecording(person)}>Colocar {person.name}</Button>
                      ))}
                    </div>
                  </div>
                )}
                <Found rows={(all as LinkedDriver[]).filter((row) => inSituation(situation, row.active))} text={driverText}>{(rows) => (
                  <div className="reg-grid">
                    {rows.map((row) => (
                      <article key={row.id} className="reg-card">
                        <h2>{row.name}</h2>
                        <div className="row">
                          {row.autonomous && <Badge tone="info">Autônomo</Badge>}
                          <Trip shipmentId={row.openShipmentId} active={row.active} />
                          <AccessBadge driver={row} />
                        </div>
                        <Phone value={row.phone} />
                        {row.userName && row.userName !== row.name && <p className="small">Em Pessoas: {row.userName}</p>}
                        {!row.userId && row.active && people.data?.some((person) => !person.driver && similarName(person.name, row.name)) && (
                          <p className="small soft">Há uma pessoa com nome parecido. Confira se é a mesma.</p>
                        )}
                        {canEdit && row.active && all.some((other) => other.id !== row.id && similarName(other.name, row.name)) && (
                          <p className="small soft">Há outro motorista com nome parecido. Se for o mesmo, junte os cadastros.</p>
                        )}
                        {row.licenseCategory && <p>CNH categoria {row.licenseCategory}</p>}
                        <Expiry label="CNH" value={row.licenseValidUntil} />
                        {row.rntrc && <p className="small">RNTRC próprio <span className="mono">{row.rntrc}</span></p>}
                        <Expiry label="RNTRC próprio" value={row.rntrcValidUntil} />
                        {row.carrierName && <p className="small soft">Transportadora: {row.carrierName}</p>}
                        <Expiry label="RNTRC da transportadora" value={carrierRntrc(row.carrierPartnerId)} />
                        {row.notes && <p className="small soft">{row.notes}</p>}
                        {(canEdit || givesAccess) && (
                          <div className="row reg-actions">
                            {givesAccess && row.active && (!row.userId || (row.userStatus === 'ACTIVE' && row.userDrives)) && (
                              <Button small variant={row.userId ? undefined : 'primary'} data-guia="frota-motorista-codigo" icon={Smartphone} onClick={() => give(row, !!row.userId)}>
                                {row.userId ? 'Novo código' : 'Dar acesso'}
                              </Button>
                            )}
                            {manages && row.active && !row.userId && <Button small onClick={() => setLinking(row)}>Ligar a uma pessoa</Button>}
                            {manages && row.userId && (
                              <Button small busy={unlink.isPending} onClick={() => unlink.mutate({ id: row.id, body: { userId: null } })}>Desligar da pessoa</Button>
                            )}
                            {canEdit && <Button small icon={Pencil} onClick={() => setDriver(row)}>Editar</Button>}
                            {canEdit && row.active && all.length > 1 && (
                              <Button small icon={Merge} onClick={() => setMerging(row)}>Juntar repetido</Button>
                            )}
                            {canEdit && <ActiveButton name="drivers" id={row.id} active={row.active} />}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}</Found>
              </>
            );
          }}</Loaded>
        )}
      </Card>
      {vehicle && <VehicleDialog vehicle={vehicle === 'new' ? undefined : vehicle} carriers={carriers} onClose={() => setVehicle(null)} />}
      {driver && <DriverDialog driver={driver === 'new' ? undefined : driver} carriers={carriers} onClose={() => setDriver(null)} />}
      {dialogs}
      {linking && people.data && <LinkPersonDialog driver={linking} people={people.data} onClose={() => setLinking(null)} />}
      {merging && drivers.data && (
        <MergeDialog kept={merging} all={drivers.data as LinkedDriver[]} onClose={() => setMerging(null)} />
      )}
      {recording && <LinkRecordDialog person={recording} drivers={free} onClose={() => setRecording(null)} />}
    </>
  );
}

const vehicleText = (row: Vehicle) =>
  words(plate(row.plate), VEHICLE_KINDS[row.kind], row.description, row.carrierName, row.notes);
const driverText = (row: LinkedDriver) => words(
  row.name, row.userName, row.carrierName, row.phone, row.phone && phoneText(row.phone), row.licenseCategory, row.notes,
);

/** Cartões que sobraram da busca do alto; sem nenhum, diz o que não achou. */
function Found<T>({ rows, text, children }: { rows: T[]; text: (row: T) => string; children: (rows: T[]) => ReactNode }) {
  const found = usePageSearch(rows, text);
  if (found.rows.length === 0) {
    return (
      <Empty
        title={found.query ? `Nada com “${found.query}” aqui` : 'Nada com essa situação'}
        action={found.query ? <Button onClick={found.clear}>Limpar busca</Button> : undefined}
      />
    );
  }
  return <>{children(found.rows)}</>;
}

/** O mesmo motorista cadastrado duas vezes: fica um, com as viagens dos dois. */
function MergeDialog({ kept, all, onClose }: { kept: LinkedDriver; all: LinkedDriver[]; onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const [duplicate, setDuplicate] = useState('');
  const [invalid, setInvalid] = useState('');
  const others = all.filter((row) => row.id !== kept.id)
    .sort((a, b) => Number(similarName(b.name, kept.name)) - Number(similarName(a.name, kept.name)));
  const chosen = others.find((row) => row.id === duplicate);
  const merge = useMutation({
    mutationFn: () => send<{ data: { trips: number } }>('POST', `/registry/drivers/${kept.id}/merge`, { duplicateId: duplicate }),
    onSuccess: async ({ data }) => {
      await Promise.all(['drivers', 'people', 'shipments', 'audit'].map((key) => client.invalidateQueries({ queryKey: [key] })));
      toast(data.trips
        ? `Cadastros juntados. ${plural(data.trips, 'viagem passou', 'viagens passaram')} para ${kept.name}.`
        : 'Cadastros juntados.');
      onClose();
    },
  });
  return (
    <FormDialog
      title={`Juntar cadastro repetido de ${kept.name}`}
      action="Juntar cadastros"
      busy={merge.isPending}
      error={invalid || (merge.error ? messageOf(merge.error) : '')}
      onClose={onClose}
      onSubmit={() => {
        setInvalid(chosen ? '' : 'Escolha o cadastro repetido.');
        if (chosen) merge.mutate();
      }}
    >
      <PickerField
        label="Qual cadastro é o repetido?"
        value={duplicate}
        onChange={(id) => { setDuplicate(id); setInvalid(''); merge.reset(); }}
        options={[
          { value: '', label: 'Escolha' },
          ...others.map((row) => ({
            value: row.id,
            label: [row.name, row.phone && phoneText(row.phone), !row.active && 'desativado'].filter(Boolean).join(', '),
          })),
        ]}
      />
      {chosen && (
        <Notice tone="warn">
          Fica só o cadastro de {kept.name}. As viagens de {chosen.name} passam para ele, e o que estiver
          vazio nele é preenchido com o do repetido. O repetido sai da lista e não dá para separar depois.
        </Notice>
      )}
    </FormDialog>
  );
}

/** Diz sem rodeio se o motorista entra no sistema. */
function AccessBadge({ driver }: { driver: LinkedDriver }) {
  if (!driver.userId) return <Badge tone="info">Sem acesso ao aplicativo</Badge>;
  if (driver.userStatus !== 'ACTIVE') return <Badge tone="warn">Acesso suspenso</Badge>;
  if (!driver.userDrives) return <Badge tone="warn">Sem o papel Transportador</Badge>;
  return <Badge tone="ok" icon={Smartphone}>Com acesso ao aplicativo</Badge>;
}

function Warnings({ count }: { count: number }) {
  const term = useTerm('alerts.documentDays', 30);
  if (!count) return null;
  return (
    <div style={{ padding: '14px 20px 0' }}>
      <Notice tone="warn">
        {count === 1 ? '1 cadastro ativo tem' : `${count} cadastros ativos têm`} documento vencido ou que vence em {plural(term, 'dia', 'dias')}.
      </Notice>
    </div>
  );
}

function Trip({ shipmentId, active }: { shipmentId: string | null; active: boolean }) {
  if (shipmentId) return <Link to="/embarques"><Badge tone="tag">Em viagem, ver embarques</Badge></Link>;
  return active ? <Badge tone="ok">Livre</Badge> : <Badge tone="warn">Desativado</Badge>;
}

type Carriers = ReturnType<typeof usePartners>;

/** Só transportadoras ativas; a atual continua na lista para não sumir ao editar. */
function CarrierField({ value, current, carriers, onChange }: {
  value: string;
  current?: { carrierPartnerId: string | null; carrierName: string | null };
  carriers: Carriers;
  onChange: (id: string) => void;
}) {
  const options = (carriers.data ?? []).filter((partner) => partner.kind === 'CARRIER' && partner.active);
  const kept = current?.carrierPartnerId && !options.some((partner) => partner.id === current.carrierPartnerId);
  // "Não sei" não é "não tem": só manda cadastrar quando a lista chegou.
  const hint = !carriers.data
    ? carriers.isError ? 'Não deu para carregar as transportadoras.' : 'Carregando as transportadoras…'
    : options.length === 0 ? 'Cadastre transportadoras na tela Parceiros.' : undefined;
  return (
    <Field label="Transportadora" hint={hint}>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Sem transportadora</option>
        {kept && <option value={current!.carrierPartnerId!}>{current!.carrierName}</option>}
        {options.map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}
      </select>
    </Field>
  );
}

function vehicleForm(vehicle?: Vehicle) {
  return {
    plate: vehicle?.plate ?? '',
    kind: vehicle?.kind ?? '',
    description: vehicle?.description ?? '',
    capacityHead: vehicle?.capacityHead != null ? String(vehicle.capacityHead) : '',
    carrierPartnerId: vehicle?.carrierPartnerId ?? '',
    licenseValidUntil: vehicle?.licenseValidUntil ?? '',
    notes: vehicle?.notes ?? '',
  };
}

function vehicleBody(form: ReturnType<typeof vehicleForm>) {
  return {
    plate: form.plate.replace(/[-\s]/g, '').toUpperCase(),
    kind: form.kind,
    description: form.description.trim() || null,
    capacityHead: form.capacityHead.trim() ? Number(form.capacityHead) : null,
    carrierPartnerId: form.carrierPartnerId || null,
    licenseValidUntil: form.licenseValidUntil || null,
    notes: form.notes.trim() || null,
  };
}

function VehicleDialog({ vehicle, carriers, onClose }: { vehicle?: Vehicle; carriers: Carriers; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(() => vehicleForm(vehicle));
  const [invalid, setInvalid] = useState('');
  const save = useSaveRegistry('vehicles', () => {
    toast(vehicle ? 'Veículo salvo.' : 'Veículo cadastrado.');
    onClose();
  });
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = () => {
    const body = vehicleBody(form);
    let problem = '';
    if (!/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(body.plate)) problem = 'Escreva a placa como ABC1234 ou ABC1D23.';
    else if (!body.kind) problem = 'Escolha o tipo.';
    else if (body.capacityHead !== null && !(Number.isInteger(body.capacityHead) && body.capacityHead >= 1 && body.capacityHead <= 500)) {
      problem = 'A capacidade vai de 1 a 500 cabeças, sem vírgula.';
    }
    setInvalid(problem);
    if (!problem) save.mutate({ id: vehicle?.id, body: vehicle ? changes(vehicleBody(vehicleForm(vehicle)), body) : body });
  };

  return (
    <FormDialog
      title={vehicle ? `Editar ${vehicle.plate}` : 'Cadastrar veículo'}
      action={vehicle ? 'Salvar veículo' : 'Cadastrar veículo'}
      busy={save.isPending}
      error={invalid || (save.error ? messageOf(save.error) : '')}
      onClose={onClose}
      onSubmit={submit}
    >
      <div className="form-row">
        <Field label="Placa">
          <input value={form.plate} onChange={set('plate')} maxLength={8} autoComplete="off" autoCapitalize="characters" />
        </Field>
        <Field label="Tipo">
          <select value={form.kind} onChange={set('kind')}>
            <option value="">Escolha</option>
            {Object.entries(VEHICLE_KINDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Descrição" hint="Para reconhecer, como caminhão azul de dois andares.">
        <input value={form.description} onChange={set('description')} maxLength={120} />
      </Field>
      <div className="form-row">
        <Field label="Quantas cabeças leva">
          <input inputMode="numeric" value={form.capacityHead} onChange={set('capacityHead')} maxLength={3} />
        </Field>
        <Field label="Licenciamento vale até">
          <input type="date" value={form.licenseValidUntil} onChange={set('licenseValidUntil')} />
        </Field>
      </div>
      <CarrierField
        value={form.carrierPartnerId}
        current={vehicle}
        carriers={carriers}
        onChange={(id) => setForm((current) => ({ ...current, carrierPartnerId: id }))}
      />
      <Field label="Observação">
        <textarea value={form.notes} onChange={set('notes')} maxLength={500} />
      </Field>
    </FormDialog>
  );
}

function driverForm(driver?: LinkedDriver) {
  return {
    name: driver?.name ?? '',
    phone: driver?.phone ?? '',
    licenseCategory: driver?.licenseCategory ?? '',
    licenseValidUntil: driver?.licenseValidUntil ?? '',
    autonomous: driver?.autonomous ? 'yes' : 'no',
    rntrc: driver?.rntrc ?? '',
    rntrcValidUntil: driver?.rntrcValidUntil ?? '',
    carrierPartnerId: driver?.carrierPartnerId ?? '',
    notes: driver?.notes ?? '',
  };
}

function driverBody(form: ReturnType<typeof driverForm>) {
  const autonomous = form.autonomous === 'yes';
  return {
    name: form.name.trim(),
    phone: form.phone.trim() || null,
    licenseCategory: form.licenseCategory || null,
    licenseValidUntil: form.licenseValidUntil || null,
    autonomous,
    rntrc: autonomous ? form.rntrc.trim() || null : null,
    rntrcValidUntil: autonomous ? form.rntrcValidUntil || null : null,
    carrierPartnerId: form.carrierPartnerId || null,
    notes: form.notes.trim() || null,
  };
}

function DriverDialog({ driver, carriers, onClose }: { driver?: LinkedDriver; carriers: Carriers; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(() => driverForm(driver));
  const [invalid, setInvalid] = useState('');
  const save = useSaveRegistry('drivers', () => {
    toast(driver ? 'Motorista salvo.' : 'Motorista cadastrado.');
    onClose();
  });
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = () => {
    const body = driverBody(form);
    const problem = body.name.length < 2 ? 'Escreva o nome.' : '';
    setInvalid(problem);
    if (!problem) save.mutate({ id: driver?.id, body: driver ? changes(driverBody(driverForm(driver)), body) : body });
  };

  return (
    <FormDialog
      title={driver ? `Editar ${driver.name}` : 'Cadastrar motorista'}
      action={driver ? 'Salvar motorista' : 'Cadastrar motorista'}
      busy={save.isPending}
      error={invalid || (save.error ? messageOf(save.error) : '')}
      onClose={onClose}
      onSubmit={submit}
    >
      <Field label="Nome" hint={driver?.userId ? 'Nome e telefone são da pessoa: mudam em Pessoas.' : undefined}>
        <input value={form.name} onChange={set('name')} maxLength={120} autoComplete="off" disabled={!!driver?.userId} />
      </Field>
      <Field label="Telefone">
        <input type="tel" value={form.phone} onChange={set('phone')} maxLength={30} autoComplete="off" disabled={!!driver?.userId} />
      </Field>
      <div className="form-row">
        <Field label="Categoria da CNH">
          <select value={form.licenseCategory} onChange={set('licenseCategory')}>
            <option value="">Não informar</option>
            {LICENSES.map((code) => <option key={code}>{code}</option>)}
          </select>
        </Field>
        <Field label="CNH vale até">
          <input type="date" value={form.licenseValidUntil} onChange={set('licenseValidUntil')} />
        </Field>
      </div>
      <Choice
        label="É autônomo?"
        value={form.autonomous}
        onChange={(value) => setForm((current) => ({ ...current, autonomous: value }))}
        options={[{ value: 'no', label: 'Não' }, { value: 'yes', label: 'Sim, dono do próprio RNTRC' }]}
      />
      {form.autonomous === 'yes' && (
        <>
          <div className="form-row">
            <Field label="RNTRC do motorista">
              <input value={form.rntrc} onChange={set('rntrc')} maxLength={20} autoComplete="off" />
            </Field>
            <Field label="RNTRC vale até">
              <input type="date" value={form.rntrcValidUntil} onChange={set('rntrcValidUntil')} />
            </Field>
          </div>
          <AnttHint />
        </>
      )}
      <CarrierField
        value={form.carrierPartnerId}
        current={driver}
        carriers={carriers}
        onChange={(id) => setForm((current) => ({ ...current, carrierPartnerId: id }))}
      />
      <Field label="Observação">
        <textarea value={form.notes} onChange={set('notes')} maxLength={500} />
      </Field>
    </FormDialog>
  );
}
