import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { VEHICLE_KINDS } from '../lib/labels';
import { plural } from '../lib/format';
import { useDrivers, usePartners, useVehicles } from '../lib/queries';
import type { Driver, Person, Vehicle } from '../lib/types';
import { Badge, Button, Card, Choice, Empty, Field, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import {
  ActiveButton, AnttHint, changes, Expiry, expiry, FormDialog, inSituation, matches, Phone, SituationFilter,
  useCanEdit, useSaveRegistry, type Situation,
} from './partners';

const LICENSES = ['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE'];
type Tab = 'veiculos' | 'motoristas';
/** Motorista ligado a quem entra no sistema. */
type LinkedDriver = Driver & { userId: string | null; userName: string | null };

const warns = (value: string | null | undefined) => ['late', 'soon'].includes(expiry(value) ?? '');

export function FleetPage() {
  const canEdit = useCanEdit();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('aba') === 'motoristas' ? 'motoristas' : 'veiculos';
  const vehicles = useVehicles(true);
  const drivers = useDrivers(true);
  // Sem os parceiros a frota continua na tela, avisando que não deu para ver as transportadoras.
  const carriers = usePartners(true);
  const partners = carriers.data ?? [];
  const [vehicle, setVehicle] = useState<Vehicle | 'new' | null>(null);
  const [driver, setDriver] = useState<LinkedDriver | 'new' | null>(null);
  const [search, setSearch] = useState('');
  const [situation, setSituation] = useState<Situation>('active');
  const carrierRntrc = (id: string | null) => partners.find((partner) => partner.id === id)?.rntrcValidUntil;

  const filters = (placeholder: string) => (
    <div className="filters">
      <Field label="Procurar" className="grow">
        <input type="search" placeholder={placeholder} value={search} onChange={(event) => setSearch(event.target.value)} />
      </Field>
      <SituationFilter value={situation} onChange={setSituation} />
    </div>
  );
  const nothingFound = <Empty title="Nada com esses filtros">Mude a busca ou a situação.</Empty>;

  return (
    <>
      <PageHead
        title="Frota"
        actions={canEdit && (tab === 'veiculos'
          ? <Button variant="primary" icon={Plus} onClick={() => setVehicle('new')}>Cadastrar veículo</Button>
          : <Button variant="primary" icon={Plus} onClick={() => setDriver('new')}>Cadastrar motorista</Button>)}
      >
        Caminhões e motoristas que levam o gado.
      </PageHead>
      <div className="reg-tabs">
        <Tabs<Tab>
          value={tab}
          onChange={(next) => {
            setSearch('');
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
            const rows = all.filter((row) => inSituation(situation, row.active) &&
              matches(search, row.plate, row.plate.replace(/^(.{3})/, '$1-'), row.description, row.carrierName));
            const late = all.filter((row) => row.active && (warns(row.licenseValidUntil) || warns(carrierRntrc(row.carrierPartnerId)))).length;
            return (
              <>
                {filters('Placa, descrição ou transportadora')}
                <Warnings count={late} />
                {rows.length === 0 ? nothingFound : (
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
                )}
              </>
            );
          }}</Loaded>
        ) : (
          <Loaded query={drivers}>{(all) => {
            if (all.length === 0) {
              return <Empty title="Nenhum motorista cadastrado">{canEdit ? 'Cadastre quem dirige os embarques.' : 'Peça ao responsável pela fazenda para cadastrar.'}</Empty>;
            }
            const rows = (all as LinkedDriver[]).filter((row) => inSituation(situation, row.active) &&
              matches(search, row.name, row.carrierName, row.phone));
            const late = all.filter((row) => row.active && (warns(row.licenseValidUntil) || warns(row.rntrcValidUntil) || warns(carrierRntrc(row.carrierPartnerId)))).length;
            return (
              <>
                {filters('Nome, telefone ou transportadora')}
                <Warnings count={late} />
                {rows.length === 0 ? nothingFound : (
                  <div className="reg-grid">
                    {rows.map((row) => (
                      <article key={row.id} className="reg-card">
                        <h2>{row.name}</h2>
                        <div className="row">
                          {row.autonomous && <Badge tone="info">Autônomo</Badge>}
                          <Trip shipmentId={row.openShipmentId} active={row.active} />
                        </div>
                        <Phone value={row.phone} />
                        {row.userName && <p className="small">Entra no sistema como {row.userName}</p>}
                        {row.licenseCategory && <p>CNH categoria {row.licenseCategory}</p>}
                        <Expiry label="CNH" value={row.licenseValidUntil} />
                        {row.rntrc && <p className="small">RNTRC próprio <span className="mono">{row.rntrc}</span></p>}
                        <Expiry label="RNTRC próprio" value={row.rntrcValidUntil} />
                        {row.carrierName && <p className="small soft">Transportadora: {row.carrierName}</p>}
                        <Expiry label="RNTRC da transportadora" value={carrierRntrc(row.carrierPartnerId)} />
                        {row.notes && <p className="small soft">{row.notes}</p>}
                        {canEdit && (
                          <div className="row reg-actions">
                            <Button small icon={Pencil} onClick={() => setDriver(row)}>Editar</Button>
                            <ActiveButton name="drivers" id={row.id} active={row.active} />
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </>
            );
          }}</Loaded>
        )}
      </Card>
      {vehicle && <VehicleDialog vehicle={vehicle === 'new' ? undefined : vehicle} carriers={carriers} onClose={() => setVehicle(null)} />}
      {driver && <DriverDialog driver={driver === 'new' ? undefined : driver} carriers={carriers} onClose={() => setDriver(null)} />}
    </>
  );
}

function Warnings({ count }: { count: number }) {
  if (!count) return null;
  return (
    <div style={{ padding: '14px 20px 0' }}>
      <Notice tone="warn">
        {count === 1 ? '1 cadastro ativo tem' : `${count} cadastros ativos têm`} documento vencido ou que vence em 30 dias.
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

/** Quem pode ver a lista de pessoas escolhe; os demais só veem o nome. */
function LoginField({ driver, value, onChange }: { driver?: LinkedDriver; value: string; onChange: (id: string) => void }) {
  const manages = useAuth().can('users.manage');
  const people = useQuery({
    queryKey: ['people'],
    enabled: manages,
    queryFn: async () => (await get<{ data: Person[] }>('/admin/users')).data,
  });
  const drivers = useDrivers(true);
  if (!manages) {
    return (
      <p className="soft small">
        {driver?.userName ? `Entra no sistema como ${driver.userName}.` : 'Ainda não entra no sistema.'} Quem muda isto é o administrador.
      </p>
    );
  }
  const taken = new Set((drivers.data as LinkedDriver[] | undefined)?.filter((item) => item.id !== driver?.id).map((item) => item.userId));
  const options = (people.data ?? []).filter((person) => person.status === 'ACTIVE' && person.roles.includes('TRAN') && !taken.has(person.id));
  const kept = driver?.userId && !options.some((person) => person.id === driver.userId);
  const hint = people.error ? 'Não deu para carregar as pessoas.'
    : people.data && options.length === 0 && !kept ? 'Para aparecer aqui, cadastre em Pessoas com o papel Transportador.'
      : 'A pessoa escolhida vê as viagens deste motorista e avisa da estrada. Precisa ter o papel Transportador.';
  return (
    <Field label="Entra no sistema como" hint={hint}>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Ninguém</option>
        {kept && <option value={driver.userId!}>{driver.userName}</option>}
        {options.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
    </Field>
  );
}

function driverForm(driver?: LinkedDriver) {
  return {
    name: driver?.name ?? '',
    userId: driver?.userId ?? '',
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
    userId: form.userId || null,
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
    // Cadastro novo sem pessoa ligada não manda o campo.
    const { userId, ...unlinked } = body;
    if (!problem) save.mutate({ id: driver?.id, body: driver ? changes(driverBody(driverForm(driver)), body) : userId ? body : unlinked });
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
      <Field label="Nome">
        <input value={form.name} onChange={set('name')} maxLength={120} autoComplete="off" />
      </Field>
      <Field label="Telefone">
        <input type="tel" value={form.phone} onChange={set('phone')} maxLength={30} autoComplete="off" />
      </Field>
      <LoginField driver={driver} value={form.userId} onChange={(userId) => setForm((current) => ({ ...current, userId }))} />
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
