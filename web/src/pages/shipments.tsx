import { useQuery } from '@tanstack/react-query';
import { Download, FileText, PackageCheck, Plus, Printer, Search, Truck } from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';

import { inWithdrawal, onFarm } from '../lib/animals';
import { get, saveBlob } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, dateTime, kg, NONE, number, plural, today } from '../lib/format';
import { label, PURPOSES, SHIPMENT_STATUS } from '../lib/labels';
import { useAnimals, usePaddocks, useShipments } from '../lib/queries';
import { useRecord } from '../lib/record';
import type { Shipment, ShipmentDetail } from '../lib/types';
import { uuidv7 } from '../lib/uuid';
import { AnimalPicker } from '../ui/animal-picker';
import { Badge, Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

type Destination = { id: string; name: string; municipality: string | null; uf: string | null };

const statusTone = (status: Shipment['status']) =>
  status === 'DISPATCHED' ? 'info' : status === 'RECEIVED' ? 'ok' : status === 'RECEIVED_WITH_DISCREPANCY' ? 'warn' : 'plain';

const route = (shipment: { originName: string; destinationName: string | null }) =>
  `${shipment.originName} → ${shipment.destinationName ?? NONE}`;

/** Enter em campo de busca (ou leitor de chip) não pode enviar o formulário. */
function holdEnter(event: KeyboardEvent) {
  if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') event.preventDefault();
}

export function ShipmentsPage() {
  const { canRecord } = useAuth();
  const query = useShipments();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <>
      <PageHead
        title="Embarques e GTA"
        actions={canRecord('SHIPMENT_DISPATCHED') && (
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Montar embarque</Button>
        )}
      >
        Animais que saíram ou estão para chegar, com a guia de cada viagem.
      </PageHead>
      <Loaded query={query}>{(shipments) => <Content shipments={shipments} onOpen={setOpenId} />}</Loaded>
      {creating && <NewShipment onClose={() => setCreating(false)} />}
      {openId && (
        <Detail
          key={openId}
          shipmentId={openId}
          row={query.data?.find((shipment) => shipment.shipmentId === openId)}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  );
}

function Content({ shipments, onOpen }: { shipments: Shipment[]; onOpen: (id: string) => void }) {
  const [tab, setTab] = useState<'open' | 'history'>('open');
  const [text, setText] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [printing, setPrinting] = useState(false);

  const inTransit = shipments.filter((shipment) => shipment.status === 'DISPATCHED');
  const withoutGta = inTransit.filter((shipment) => !shipment.gtaNumber).length;
  const travelling = inTransit.reduce((sum, shipment) => sum + shipment.animalCount, 0);
  const different = shipments.filter((shipment) => shipment.missingCount > 0).length;

  const tabRows = tab === 'open' ? inTransit : shipments.filter((shipment) => shipment.status !== 'DISPATCHED');
  const term = text.trim().toLowerCase();
  const plateTerm = term.replace(/[^a-z0-9]/g, '');
  const history = tab === 'history';
  const start = history && from ? new Date(`${from}T00:00:00-03:00`).getTime() : null;
  const end = history && to ? new Date(`${to}T23:59:59.999-03:00`).getTime() : null;
  const rows = tabRows.filter((shipment) => {
    if (term && ![shipment.originName, shipment.destinationName, shipment.gtaNumber, shipment.vehiclePlate]
      .some((value) => value?.toLowerCase().includes(term))
      && !(plateTerm && shipment.vehiclePlate?.toLowerCase().replace(/[^a-z0-9]/g, '').includes(plateTerm))) return false;
    if (start === null && end === null) return true;
    if (!shipment.dispatchedAt) return false;
    const left = new Date(shipment.dispatchedAt).getTime();
    return (start === null || left >= start) && (end === null || left <= end);
  });

  const columns: Column<Shipment>[] = [
    { id: 'route', label: 'Rota', render: route, sort: route },
    { id: 'left', label: 'Saída', render: (row) => date(row.dispatchedAt), sort: (row) => row.dispatchedAt },
    { id: 'purpose', label: 'Finalidade', render: (row) => label(PURPOSES, row.purpose), sort: (row) => label(PURPOSES, row.purpose) },
    { id: 'plate', label: 'Placa', render: (row) => row.vehiclePlate ? <span className="mono">{row.vehiclePlate}</span> : NONE, sort: (row) => row.vehiclePlate },
    {
      id: 'gta',
      label: 'GTA',
      render: (row) => row.gtaNumber
        ? <span className="mono">{row.gtaNumber}{row.gtaUf && ` ${row.gtaUf}`}</span>
        : <Badge tone="warn">Sem GTA</Badge>,
      sort: (row) => row.gtaNumber,
    },
    { id: 'count', label: 'Animais', numeric: true, render: (row) => number(row.animalCount), sort: (row) => row.animalCount },
    { id: 'weight', label: 'Peso total', numeric: true, render: (row) => kg(row.totalWeightKg), sort: (row) => row.totalWeightKg === null ? null : Number(row.totalWeightKg) },
    {
      id: 'status',
      label: 'Situação',
      render: (row) => <Badge tone={statusTone(row.status)}>{label(SHIPMENT_STATUS, row.status)}</Badge>,
      sort: (row) => label(SHIPMENT_STATUS, row.status),
    },
  ];

  const print = () => {
    // Sem paginação na impressão: a barra de páginas não sai no papel.
    flushSync(() => setPrinting(true));
    window.print();
    setPrinting(false);
  };

  return (
    <div className="stack">
      <section className="card stats" aria-label="Resumo dos embarques">
        <Stat title="Em viagem" value={inTransit.length} note="Embarques abertos" />
        <Stat title="Sem GTA" value={withoutGta} note="Em viagem sem guia" />
        <Stat title="Animais em viagem" value={travelling} note="Somando os embarques abertos" />
        <Stat title="Com animal faltando" value={different} note="Não apareceu na chegada" />
      </section>

      <Tabs
        value={tab}
        tabs={[{ id: 'open', label: 'Em andamento' }, { id: 'history', label: 'Histórico' }]}
        onChange={setTab}
      />

      <Card flush>
        <div className="filters">
          <Field label="Procurar" className="grow">
            <input value={text} placeholder="Placa, origem, destino ou GTA" onChange={(event) => setText(event.target.value)} />
          </Field>
          {history && (
            <>
              <Field label="Saída de"><input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></Field>
              <Field label="Saída até"><input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></Field>
            </>
          )}
          <Button icon={Download} disabled={rows.length === 0} onClick={() => downloadCsv(rows)}>Baixar planilha</Button>
          <Button icon={Printer} disabled={rows.length === 0} onClick={print}>Imprimir</Button>
        </div>
        {rows.length > 0 ? (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(row) => row.shipmentId}
            onOpen={(row) => onOpen(row.shipmentId)}
            pageSize={printing ? rows.length : 25}
            noun={['embarque', 'embarques']}
          />
        ) : tabRows.length > 0 ? (
          <Empty title="Nenhum embarque com esse filtro">Mude a busca ou as datas.</Empty>
        ) : history ? (
          <Empty title="Nenhum embarque no histórico">Os embarques aparecem aqui depois da chegada.</Empty>
        ) : (
          <Empty title="Nenhum embarque em viagem">Quando os animais saírem, a viagem aparece aqui.</Empty>
        )}
      </Card>
    </div>
  );
}

function Stat({ title, value, note }: { title: string; value: number; note: string }) {
  return (
    <div className="stat">
      <span>{title}</span>
      <strong>{number(value)}</strong>
      <small className="soft">{note}</small>
    </div>
  );
}

function downloadCsv(rows: Shipment[]) {
  const cell = (value: string) => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const day = (value: string | null) => value ? date(value) : '';
  const lines = [
    ['Origem', 'Destino', 'Saída', 'Finalidade', 'Placa', 'GTA', 'UF da GTA', 'Animais', 'Peso total (kg)', 'Situação', 'Previsão de chegada', 'Chegada'],
    ...rows.map((row) => [
      row.originName,
      row.destinationName ?? '',
      day(row.dispatchedAt),
      label(PURPOSES, row.purpose),
      row.vehiclePlate ?? '',
      row.gtaNumber ?? '',
      row.gtaUf ?? '',
      String(row.animalCount),
      row.totalWeightKg === null ? '' : String(Number(row.totalWeightKg)).replace('.', ','),
      label(SHIPMENT_STATUS, row.status),
      day(row.expectedArrival),
      day(row.receivedAt),
    ]),
  ];
  const content = lines.map((line) => line.map(cell).join(';')).join('\r\n');
  saveBlob(new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' }), `embarques-${today()}.csv`);
}

function Detail({ shipmentId, row, onClose }: { shipmentId: string; row: Shipment | undefined; onClose: () => void }) {
  const { user, canRecord } = useAuth();
  const [view, setView] = useState<'detail' | 'gta' | 'receive'>('detail');
  const toast = useToast();
  const found = useRecord(() => toast('Entrada registrada. O animal está nesta fazenda.'));
  const query = useQuery({
    queryKey: ['shipments', shipmentId],
    queryFn: () => get<ShipmentDetail>(`/shipments/${shipmentId}`),
  });
  const shipment = query.data;

  if (shipment && view === 'gta') return <GtaForm key="gta" shipment={shipment} onClose={onClose} />;
  if (shipment && view === 'receive') return <ReceiveForm key="receive" shipment={shipment} onClose={onClose} />;

  const open = shipment?.status === 'DISPATCHED';
  const isDestination = shipment?.destinationPropertyId === user.propertyId;
  const canGta = open && canRecord('GTA_REGISTERED');
  const canReceive = open && isDestination && canRecord('SHIPMENT_RECEIVED');
  const actions = (canGta || canReceive) && (
    <>
      {canGta && <Button icon={FileText} onClick={() => setView('gta')}>Informar GTA</Button>}
      {canReceive && (
        <Button variant="primary" icon={PackageCheck} onClick={() => setView('receive')}>Receber</Button>
      )}
    </>
  );

  return (
    <Dialog key="detail" title="Embarque" wide onClose={onClose} footer={actions || undefined}>
      <Loaded query={query}>
        {(data) => (
          <div className="stack">
            <div className="row">
              <Truck size={20} aria-hidden />
              <strong className="break">{route(data)}</strong>
              <Badge tone={statusTone(data.status)}>{label(SHIPMENT_STATUS, data.status)}</Badge>
            </div>
            <div className="form-row">
              <Info title="Finalidade">{label(PURPOSES, data.purpose)}</Info>
              <Info title="Saída">{dateTime(data.dispatchedAt)}</Info>
              <Info title="Previsão de chegada">{date(data.expectedArrival)}</Info>
              <Info title="Chegada">{dateTime(data.receivedAt)}</Info>
              <Info title="Placa">{data.vehiclePlate ? <span className="mono">{data.vehiclePlate}</span> : NONE}</Info>
              <Info title="GTA">
                {data.gtaNumber
                  ? <span className="mono break">{data.gtaNumber}{data.gtaUf && ` ${data.gtaUf}`}</span>
                  : <Badge tone="warn">Sem GTA</Badge>}
              </Info>
              <Info title="Peso total (última pesagem)">{kg(row?.totalWeightKg)}</Info>
            </div>
            {data.status === 'DISPATCHED' && !isDestination && (
              <Notice>A chegada é confirmada pela fazenda de destino.</Notice>
            )}
            {found.error && <Notice tone="warn">{messageOf(found.error)}</Notice>}
            {data.animals.some(stillMissing) && (
              <Notice tone="warn">
                Animal que faltou continua em viagem até alguém resolver. Se ele está nesta fazenda, use "Está aqui". Se morreu, abra o animal e registre a morte.
              </Notice>
            )}
            <div>
              <h3>{plural(data.animals.length, 'animal', 'animais')}</h3>
              {data.animals.map((animal) => (
                <div key={animal.animalId} className="row" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
                  <EarTag number={animal.visualTagNumber} size={34} />
                  <AnimalName animal={animal} />
                  {stillMissing(animal) && canRecord('PROPERTY_ENTRY') && (
                    <Button
                      small
                      disabled={found.isPending}
                      onClick={() => found.mutate({
                        eventType: 'PROPERTY_ENTRY',
                        animalId: animal.animalId,
                        payload: { propertyId: user.propertyId, shipmentId, reason: 'MISSING_FOUND' },
                      })}
                    >
                      Está aqui
                    </Button>
                  )}
                  {/* A ficha só abre na fazenda onde o animal ainda consta: a de origem. */}
                  {stillMissing(animal) && data.originPropertyId === user.propertyId && <Link to={`/rebanho/${animal.animalId}`} className="small">Abrir animal</Link>}
                  {animal.discrepancy === 'MISSING' ? <Badge tone="warn">Faltou</Badge>
                    : animal.discrepancy === 'EXCESS' ? <Badge tone="warn">A mais</Badge>
                      : animal.received ? <Badge tone="ok">Chegou</Badge> : null}
                </div>
              ))}
            </div>
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

const stillMissing = (animal: ShipmentDetail['animals'][number]) =>
  animal.discrepancy === 'MISSING' && animal.lifecycleStatus === 'IN_TRANSIT';

function Info({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="soft small">{title}</div>
      <div>{children}</div>
    </div>
  );
}

function AnimalName({ animal }: { animal: ShipmentDetail['animals'][number] }) {
  return (
    <span className="break" style={{ flex: 1, minWidth: 0 }}>
      {animal.visualTagNumber ? `Brinco ${animal.visualTagNumber}` : 'Sem brinco'}
      {animal.rfidCode && <span className="mono soft small" style={{ display: 'block' }}>{animal.rfidCode}</span>}
    </span>
  );
}

function GtaForm({ shipment, onClose }: { shipment: ShipmentDetail; onClose: () => void }) {
  const toast = useToast();
  const [gtaNumber, setNumber] = useState(shipment.gtaNumber ?? '');
  const [gtaUf, setUf] = useState(shipment.gtaUf ?? '');
  const [problem, setProblem] = useState('');
  const record = useRecord(() => {
    toast('GTA informada.');
    onClose();
  });

  const submit = () => {
    if (record.isPending) return;
    if (!gtaNumber.trim() || !gtaUf) {
      setProblem('Informe o número e a UF da GTA.');
      return;
    }
    setProblem('');
    record.mutate({
      eventType: 'GTA_REGISTERED',
      subjectId: shipment.shipmentId,
      payload: { shipmentId: shipment.shipmentId, gtaNumber: gtaNumber.trim(), gtaUf },
    });
  };

  return (
    <Dialog
      title="Informar GTA"
      onClose={onClose}
      onSubmit={submit}
      footer={<Button type="submit" variant="primary" busy={record.isPending}>Informar GTA</Button>}
    >
      <div className="form">
        {(problem || record.error) && <Notice tone="warn">{problem || messageOf(record.error)}</Notice>}
        <p className="soft">{route(shipment)}</p>
        <div className="form-row">
          <Field label="Número da GTA"><input value={gtaNumber} onChange={(event) => setNumber(event.target.value)} /></Field>
          <UfField value={gtaUf} onChange={setUf} />
        </div>
      </div>
    </Dialog>
  );
}

function UfField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="UF da GTA">
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Escolha</option>
        {UFS.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
      </select>
    </Field>
  );
}

function ReceiveForm({ shipment, onClose }: { shipment: ShipmentDetail; onClose: () => void }) {
  const toast = useToast();
  const [arrived, setArrived] = useState<Set<string>>(new Set());
  const record = useRecord(() => {
    toast('Chegada registrada.');
    onClose();
  });
  const missing = shipment.animals.filter((animal) => !arrived.has(animal.animalId)).length;

  const toggle = (id: string, on: boolean) => {
    const next = new Set(arrived);
    if (on) next.add(id);
    else next.delete(id);
    setArrived(next);
  };

  return (
    <Dialog
      title="Receber embarque"
      onClose={onClose}
      onSubmit={() => {
        if (record.isPending) return;
        record.mutate({
          eventType: 'SHIPMENT_RECEIVED',
          subjectId: shipment.shipmentId,
          payload: { shipmentId: shipment.shipmentId, readAnimalIds: [...arrived] },
        });
      }}
      footer={<Button type="submit" variant="primary" busy={record.isPending}>Confirmar chegada</Button>}
    >
      <div className="stack" onKeyDown={holdEnter}>
        {record.error && <Notice tone="warn">{messageOf(record.error)}</Notice>}
        <div className="row">
          <span style={{ flex: 1 }}>Marque os animais que chegaram.</span>
          <Button small onClick={() => setArrived(new Set(shipment.animals.map((animal) => animal.animalId)))}>Marcar todos</Button>
        </div>
        <div>
          {shipment.animals.map((animal) => (
            <label key={animal.animalId} className="check" style={{ alignItems: 'center', borderBottom: '1px solid var(--line)' }}>
              <input type="checkbox" checked={arrived.has(animal.animalId)} onChange={(event) => toggle(animal.animalId, event.target.checked)} />
              <EarTag number={animal.visualTagNumber} size={34} />
              <AnimalName animal={animal} />
            </label>
          ))}
        </div>
        {missing > 0
          ? <Notice tone="warn">{missing === 1 ? '1 animal será registrado como faltando.' : `${number(missing)} animais serão registrados como faltando.`}</Notice>
          : <Notice tone="ok">Todos os animais marcados como chegados.</Notice>}
      </div>
    </Dialog>
  );
}

function NewShipment({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const animals = useAnimals();
  const paddocks = usePaddocks();
  const [shipmentId] = useState(() => uuidv7());
  const [destination, setDestination] = useState<Destination | null>(null);
  const [purpose, setPurpose] = useState('');
  const [plate, setPlate] = useState('');
  const [arrival, setArrival] = useState('');
  const [gtaNumber, setNumber] = useState('');
  const [gtaUf, setUf] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState('');
  const record = useRecord(() => {
    toast('Embarque registrado.');
    onClose();
  });

  const present = useMemo(() => (animals.data ?? []).filter(onFarm), [animals.data]);
  const slaughter = purpose === 'ABATE';
  const allowed = slaughter ? present.filter((animal) => !animal.quarantined && !inWithdrawal(animal)) : present;
  const chosen = new Set(allowed.filter((animal) => selected.has(animal.animalId)).map((animal) => animal.animalId));
  const left = present.length - allowed.length;
  const quarantined = present.filter((animal) => animal.quarantined).length;
  const withdrawing = present.filter(inWithdrawal).length;
  const error = problem || (record.error ? messageOf(record.error) : '');

  const submit = () => {
    if (record.isPending) return;
    const missing = !destination ? 'Escolha o destino.'
      : !purpose ? 'Escolha a finalidade.'
        : plate && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(plate) ? 'Confira a placa. Use o formato ABC1D23 ou ABC1234.'
          : !gtaNumber.trim() !== !gtaUf ? 'Informe o número e a UF da GTA, ou deixe os dois em branco.'
            : chosen.size === 0 ? 'Escolha pelo menos um animal.'
              : '';
    setProblem(missing);
    if (missing || !destination) return;
    record.mutate({
      eventType: 'SHIPMENT_DISPATCHED',
      subjectId: shipmentId,
      payload: {
        shipmentId,
        animalIds: [...chosen],
        destinationPropertyId: destination.id,
        purpose,
        ...(plate && { vehiclePlate: plate }),
        ...(arrival && { expectedArrival: new Date(`${arrival}T12:00:00-03:00`).toISOString() }),
        ...(gtaUf && { gtaNumber: gtaNumber.trim(), gtaUf }),
      },
    });
  };

  return (
    <Dialog
      title="Montar embarque"
      wide
      onClose={onClose}
      onSubmit={submit}
      footer={<Button type="submit" variant="primary" icon={Truck} busy={record.isPending}>Montar embarque</Button>}
    >
      <div className="form" onKeyDown={holdEnter}>
        {error && <ErrorNotice message={error} />}
        <DestinationField value={destination} onChange={setDestination} />
        <Choice
          label="Finalidade"
          value={purpose}
          options={Object.entries(PURPOSES).map(([value, text]) => ({ value, label: text }))}
          onChange={setPurpose}
        />
        <div className="form-row">
          <Field label="Placa (opcional)">
            <input className="mono" value={plate} maxLength={8} placeholder="ABC1D23"
              onChange={(event) => setPlate(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7))} />
          </Field>
          <Field label="Previsão de chegada (opcional)">
            <input type="date" value={arrival} min={today()} onChange={(event) => setArrival(event.target.value)} />
          </Field>
          <Field label="Número da GTA (opcional)"><input value={gtaNumber} onChange={(event) => setNumber(event.target.value)} /></Field>
          <UfField value={gtaUf} onChange={setUf} />
        </div>
        {slaughter && left > 0 && (
          <Notice tone="warn">
            {left === 1 ? '1 animal ficou de fora porque não pode ir para abate.' : `${number(left)} animais ficaram de fora porque não podem ir para abate.`}
            {quarantined > 0 && ` Em quarentena: ${number(quarantined)}.`}
            {withdrawing > 0 && ` Em carência: ${number(withdrawing)}.`}
          </Notice>
        )}
        <Loaded query={animals}>
          {() => allowed.length === 0
            ? <Empty title="Nenhum animal disponível para embarcar">{present.length === 0 ? 'Não há animais na fazenda.' : 'Todos estão em quarentena ou carência.'}</Empty>
            : (
              <Loaded query={paddocks}>
                {(list) => <AnimalPicker animals={allowed} paddocks={list} selected={chosen} onChange={setSelected} />}
              </Loaded>
            )}
        </Loaded>
      </div>
    </Dialog>
  );
}

function ErrorNotice({ message }: { message: string }) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  useEffect(() => element?.scrollIntoView({ block: 'nearest' }), [element, message]);
  return <div ref={setElement}><Notice tone="warn">{message}</Notice></div>;
}

function DestinationField({ value, onChange }: { value: Destination | null; onChange: (value: Destination | null) => void }) {
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const enabled = !value && term.length >= 2;
  const query = useQuery({
    queryKey: ['property-search', term],
    enabled,
    queryFn: async () => (await get<{ data: Destination[] }>(`/properties/search?q=${encodeURIComponent(term)}`)).data,
  });
  const place = (item: Destination) => [item.municipality, item.uf].filter(Boolean).join('/') || NONE;

  if (value) {
    return (
      <div className="field">
        <span>Destino</span>
        <div className="row">
          <span className="break" style={{ flex: 1, minWidth: 0 }}><strong>{value.name}</strong> <span className="soft">{place(value)}</span></span>
          <Button small onClick={() => onChange(null)}>Trocar destino</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <Field label="Destino" hint="Digite ao menos 2 letras do nome ou da cidade.">
        <span style={{ position: 'relative', display: 'block' }}>
          <Search size={18} aria-hidden style={{ position: 'absolute', left: 12, top: '50%', translate: '0 -50%', color: 'var(--ink-soft)' }} />
          <input style={{ paddingLeft: 38 }} value={text} onChange={(event) => setText(event.target.value)} />
        </span>
      </Field>
      {enabled && (
        <Loaded query={query}>
          {(found) => found.length === 0
            ? (
              <Notice>
                Nenhuma propriedade encontrada. O destino precisa estar cadastrado no Soberano.{' '}
                <Link to="/propriedades">Ver propriedades</Link>
              </Notice>
            )
            : (
              <div style={{ maxHeight: 200, overflowY: 'auto' }}>
                {found.map((item) => (
                  <div key={item.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line)' }}>
                    <span className="break" style={{ flex: 1, minWidth: 0 }}>{item.name}<span className="soft small" style={{ display: 'block' }}>{place(item)}</span></span>
                    <Button small aria-label={`Escolher ${item.name}`} onClick={() => onChange(item)}>Escolher</Button>
                  </div>
                ))}
              </div>
            )}
        </Loaded>
      )}
    </div>
  );
}
