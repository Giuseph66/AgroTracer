import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pill, Plus, Stethoscope, Syringe } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { inHerd, inWithdrawal, onFarm } from '../lib/animals';
import { ApiError, get, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, NONE, number, occurredAt, plural, today } from '../lib/format';
import { EXAM_TYPES, label, PRODUCT_KINDS } from '../lib/labels';
import { useSearchBox } from '../lib/page-search';
import { useAnimals, usePaddocks, useProducts } from '../lib/queries';
import { useRecord, type Fact } from '../lib/record';
import type { Animal, Paddock, Product } from '../lib/types';
import { uuidv7 } from '../lib/uuid';
import { AnimalPicker } from '../ui/animal-picker';
import { DocumentField } from '../ui/documents';
import { Badge, Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { PageSizeSelect, usePageSize } from '../ui/page-size';
import { DataTable, type Column } from '../ui/table';

const DAY_MS = 86_400_000;
const CATALOG_ROLES = ['VETE', 'PROD', 'TECN', 'ADMO'];

export type RecordKind = 'VACCINATION' | 'TREATMENT' | 'DIAGNOSIS' | 'QUARANTINE' | 'RELEASE' | 'EXAM';

export function HealthPage() {
  const { allows, canRecord, hasRole } = useAuth();
  const animals = useAnimals();
  const products = useProducts(true);
  const [dialog, setDialog] = useState<{ kind: RecordKind; animalIds?: string[] } | 'product' | null>(null);
  const [marking, setMarking] = useState<Product | null>(null);
  const manages = hasRole(...CATALOG_ROLES) && allows('HEALTH');
  const open = (kind: RecordKind, animalIds?: string[]) => setDialog({ kind, animalIds });
  const places = usePaddocks().data;
  const [params, setParams] = useSearchParams();
  const lot = params.get('lote') ?? '';
  const paddockId = params.get('pasto') ?? '';
  const setParam: SetParam = (changes) => setParams((current) => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return next;
  }, { replace: true });
  const lots = [...new Set((animals.data ?? []).filter(inHerd).flatMap((animal) => animal.herdLot?.trim() || []))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const here = (animal: Animal) => (!lot || animal.herdLot?.trim() === lot) && (!paddockId || animal.paddockId === paddockId);
  return (
    <>
      <PageHead
        title="Vacinas e remédios"
        actions={(
          <>
            {canRecord('VACCINATION') && <Button variant="primary" icon={Syringe} onClick={() => open('VACCINATION')}>Registrar aplicação</Button>}
            {canRecord('TREATMENT') && <Button icon={Pill} onClick={() => open('TREATMENT')}>Registrar tratamento</Button>}
            {canRecord('DIAGNOSIS') && <Button icon={Stethoscope} onClick={() => open('DIAGNOSIS')}>Registrar diagnóstico</Button>}
          </>
        )}
      >
        Carência, quarentena, o que já foi aplicado e os produtos da fazenda.
      </PageHead>
      <div className="stack">
        <Card flush>
          <div className="filters">
            <Field label="Lote">
              <select value={lot} onChange={(event) => setParam({ lote: event.target.value })}>
                <option value="">Todos os lotes</option>
                {lots.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </Field>
            <Field label="Pasto">
              <select value={paddockId} onChange={(event) => setParam({ pasto: event.target.value })}>
                <option value="">Todos os pastos</option>
                {places?.map((paddock) => <option key={paddock.id} value={paddock.id}>{paddock.name}</option>)}
              </select>
            </Field>
            {(lot || paddockId) && <Button variant="quiet" onClick={() => setParam({ lote: '', pasto: '' })}>Limpar filtros</Button>}
          </div>
        </Card>
        <Card title="Em carência agora" flush>
          <Loaded query={animals}>{(data) => <Withdrawal animals={data.filter(here)} paddocks={places} filtered={!!(lot || paddockId)} />}</Loaded>
        </Card>
        <Card
          title="Em quarentena"
          flush
          action={canRecord('QUARANTINE') && <Button onClick={() => open('QUARANTINE')}>Colocar em quarentena</Button>}
        >
          <Loaded query={animals}>
            {(data) => <Quarantine animals={data.filter(here)} paddocks={places} filtered={!!(lot || paddockId)} onRelease={canRecord('RELEASE') ? (id) => open('RELEASE', [id]) : undefined} />}
          </Loaded>
        </Card>
        <Card
          title="Produtos"
          flush
          action={manages && <Button icon={Plus} onClick={() => setDialog('product')}>Cadastrar produto</Button>}
        >
          <Loaded query={products}>{(data) => <Products products={data} manages={manages} onMark={setMarking} />}</Loaded>
        </Card>
        <Card title="Histórico" flush>
          <History params={params} setParam={setParam} lot={lot} paddockId={paddockId} />
        </Card>
      </div>
      {dialog === 'product' && <ProductDialog onClose={() => setDialog(null)} />}
      {marking && <TargetDialog product={marking} onClose={() => setMarking(null)} />}
      {dialog && dialog !== 'product' && <RecordDialog {...dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

const tagLink = (animalId: string, tag: string | null) => (
  <Link to={`/rebanho/${animalId}`} aria-label={`Abrir ficha do brinco ${tag ?? 'sem número'}`}>
    <EarTag number={tag} size={38} />
  </Link>
);

type SetParam = (changes: Record<string, string>) => void;

/** Onde o animal está: é o que se procura para separar o lote que tomou o remédio. */
function placeColumns(paddocks: Paddock[] | undefined): Column<Animal>[] {
  const names = new Map(paddocks?.map((paddock) => [paddock.id, paddock.name]));
  return [
    { id: 'lot', label: 'Lote', sort: (animal) => animal.herdLot || null, render: (animal) => animal.herdLot || NONE },
    { id: 'paddock', label: 'Pasto', sort: (animal) => names.get(animal.paddockId ?? '') ?? null, render: (animal) => names.get(animal.paddockId ?? '') ?? NONE },
  ];
}

function Quarantine({ animals, paddocks, filtered, onRelease }: {
  animals: Animal[];
  paddocks: Paddock[] | undefined;
  filtered: boolean;
  onRelease?: (animalId: string) => void;
}) {
  const rows = animals.filter((animal) => inHerd(animal) && animal.quarantined);
  if (rows.length === 0) return <Empty title={filtered ? 'Nenhum animal em quarentena neste lote ou pasto' : 'Nenhum animal em quarentena'} />;
  return (
    <DataTable
      rows={rows}
      rowKey={(animal) => animal.animalId}
      noun={['animal', 'animais']}
      columns={[
        { id: 'tag', label: 'Brinco', sort: (animal) => animal.visualTagNumber, render: (animal) => tagLink(animal.animalId, animal.visualTagNumber) },
        ...placeColumns(paddocks),
        {
          id: 'action',
          label: 'O que fazer',
          render: (animal) => onRelease && onFarm(animal)
            ? <Button small onClick={() => onRelease(animal.animalId)}>Tirar da quarentena</Button>
            : <Badge tone="warn">{animal.lifecycleStatus === 'IN_TRANSIT' ? 'Em viagem' : 'Em quarentena'}</Badge>,
        },
      ]}
    />
  );
}

type HealthRecord = {
  eventId: string;
  type: 'VACCINATION' | 'TREATMENT' | 'DIAGNOSIS';
  animalId: string;
  visualTagNumber: string | null;
  occurredAt: string;
  productName: string | null;
  dosage: string | null;
  condition: string | null;
  withdrawalUntil: string | null;
  actorName: string;
  documentId: string | null;
  note: string | null;
  herdLot: string | null;
  paddockName: string | null;
};

const HISTORY_TYPES = { VACCINATION: 'Aplicação', TREATMENT: 'Tratamento', DIAGNOSIS: 'Diagnóstico' };

/**
 * O histórico é grande e vem em páginas do servidor: a busca do alto vai junto no pedido,
 * senão só procuraria na página que está aberta.
 */
function History({ params, setParam, lot, paddockId }: { params: URLSearchParams; setParam: SetParam; lot: string; paddockId: string }) {
  const products = useProducts(true).data;
  const { query: typed, setQuery, report } = useSearchBox();
  const [q, setQ] = useState(typed.trim());
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const size = usePageSize();
  const type = params.get('tipo') ?? '';
  const product = params.get('produto') ?? '';
  const from = params.get('de') ?? '';
  const to = params.get('ate') ?? '';
  const waiting = params.get('carencia') === '1';
  const asked = new URLSearchParams(Object.entries({
    type, product, from, to, q, lot, paddock: paddockId, open: waiting ? '1' : '', pageSize: String(size),
  }).filter(([, value]) => value)).toString();
  // Mudou o que se procura, volta para a primeira página.
  const [turned, setTurned] = useState({ asked, page: 1 });
  const page = turned.asked === asked ? turned.page : 1;
  const turn = (next: number) => setTurned({ asked, page: next });
  const query = useQuery({
    queryKey: ['health-records', asked, page],
    placeholderData: keepPreviousData,
    queryFn: () => get<{ data: HealthRecord[]; total: number; page: number; pageSize: number }>(`/health/records?${asked}&page=${page}`),
  });
  const id = useId();
  const total = query.data?.total;
  useEffect(() => { if (total !== undefined) report(id, total); }, [id, total, report]);
  useEffect(() => () => report(id, null), [id, report]);
  const filtered = !!(type || product || from || to || waiting);
  const clear = () => {
    setQuery('');
    setParam({ tipo: '', produto: '', de: '', ate: '', carencia: '', lote: '', pasto: '' });
  };
  return (
    <>
      <div className="filters">
        <Field label="Tipo">
          <select value={type} onChange={(event) => setParam({ tipo: event.target.value })}>
            <option value="">Todos</option>
            {Object.entries(HISTORY_TYPES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
        <Field label="Produto">
          <select value={product} onChange={(event) => setParam({ produto: event.target.value })}>
            <option value="">Todos os produtos</option>
            {products?.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
          </select>
        </Field>
        <Field label="De">
          <input type="date" value={from} max={to || today()} onChange={(event) => setParam({ de: event.target.value })} />
        </Field>
        <Field label="Até">
          <input type="date" value={to} min={from || undefined} max={today()} onChange={(event) => setParam({ ate: event.target.value })} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={waiting} onChange={(event) => setParam({ carencia: event.target.checked ? '1' : '' })} />
          Só em carência
        </label>
        {filtered && <Button variant="quiet" onClick={() => setParam({ tipo: '', produto: '', de: '', ate: '', carencia: '' })}>Limpar filtros</Button>}
      </div>
      <Loaded query={query}>
        {(result) => {
          if (result.data.length === 0) {
            return filtered || q || lot || paddockId
              ? <Empty title={q ? `Nada com “${q}” no histórico` : 'Nada com estes filtros'} action={<Button onClick={clear}>Limpar busca e filtros</Button>} />
              : <Empty title="Nada registrado ainda">Vacinas, tratamentos e diagnósticos aparecem aqui.</Empty>;
          }
          const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
          return (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Brinco</th><th>O que foi feito</th><th>Quando</th><th>Onde está</th></tr>
                  </thead>
                  <tbody>
                    {result.data.map((row) => (
                      <tr key={row.eventId}>
                        <td><div>{tagLink(row.animalId, row.visualTagNumber)}</div></td>
                        <td><div>
                          <strong>{HISTORY_TYPES[row.type]}: {row.type === 'DIAGNOSIS' ? row.condition ?? NONE : row.productName ?? NONE}</strong>
                          <div className="soft small">
                            {[row.dosage && `Dose ${row.dosage}`, row.withdrawalUntil && `carência até ${date(row.withdrawalUntil)}`, row.note]
                              .filter(Boolean).join(' · ')}
                          </div>
                          {row.documentId && <Link className="small" to="/documentos">Tem documento anexado</Link>}
                        </div></td>
                        <td data-label="Quando"><div>{date(row.occurredAt)}<div className="soft small">por {row.actorName}</div></div></td>
                        <td data-label="Onde está"><div>
                          {row.herdLot ? <div>Lote {row.herdLot}</div> : !row.paddockName && NONE}
                          {row.paddockName && <div className="soft small">Pasto {row.paddockName}</div>}
                        </div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="pager">
                <span>{number(result.total)} {result.total === 1 ? 'registro' : 'registros'}{q && `, com “${q}”`}</span>
                {result.total > 15 && <PageSizeSelect />}
                {pages > 1 && (
                  <div className="row">
                    <Button small disabled={result.page <= 1} onClick={() => turn(result.page - 1)}>Anterior</Button>
                    <span>{number(result.page)} de {number(pages)}</span>
                    <Button small disabled={result.page >= pages} onClick={() => turn(result.page + 1)}>Próxima</Button>
                  </div>
                )}
              </div>
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Withdrawal({ animals, paddocks, filtered }: { animals: Animal[]; paddocks: Paddock[] | undefined; filtered: boolean }) {
  const rows = animals
    .filter((animal) => inHerd(animal) && inWithdrawal(animal))
    .sort((a, b) => Date.parse(a.withdrawalUntil!) - Date.parse(b.withdrawalUntil!));
  if (rows.length === 0) {
    return filtered
      ? <Empty title="Nenhum animal em carência neste lote ou pasto" />
      : <Empty title="Nenhum animal em carência">Pela carência de abate, todo o rebanho está liberado.</Empty>;
  }
  const daysLeft = (animal: Animal) => Math.ceil((Date.parse(animal.withdrawalUntil!) - Date.now()) / DAY_MS);
  return (
    <DataTable
      rows={rows}
      rowKey={(animal) => animal.animalId}
      noun={['animal', 'animais']}
      columns={[
        {
          id: 'tag',
          label: 'Brinco',
          sort: (animal) => animal.visualTagNumber,
          render: (animal) => tagLink(animal.animalId, animal.visualTagNumber),
        },
        ...placeColumns(paddocks),
        { id: 'until', label: 'Liberado em', sort: (animal) => animal.withdrawalUntil, render: (animal) => date(animal.withdrawalUntil) },
        {
          id: 'left',
          label: 'Quanto falta',
          render: (animal) => `${daysLeft(animal) === 1 ? 'Falta' : 'Faltam'} ${plural(daysLeft(animal), 'dia', 'dias')}`,
        },
      ]}
    />
  );
}

function Products({ products, manages, onMark }: { products: Product[]; manages: boolean; onMark: (product: Product) => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: (product: Product) =>
      send('PATCH', `/catalog/vet-products/${encodeURIComponent(product.code)}`, { active: !product.active }),
    onSuccess: async (_, product) => {
      await client.invalidateQueries({ queryKey: ['products'] });
      toast(product.active ? `${product.name} saiu do celular` : `${product.name} voltou ao celular`);
    },
  });
  if (products.length === 0) {
    return (
      <Empty title="Nenhum produto cadastrado">
        {manages ? 'Cadastre o primeiro produto para registrar aplicações.' : 'Peça ao responsável pela fazenda para cadastrar os produtos.'}
      </Empty>
    );
  }
  return (
    <>
      {toggle.error && <div style={{ padding: '0 20px 12px' }}><Notice tone="warn">{messageOf(toggle.error)}</Notice></div>}
      <DataTable
        rows={products}
        rowKey={(product) => product.code}
        noun={['produto', 'produtos']}
        columns={[
          {
            id: 'name',
            label: 'Produto',
            sort: (product) => product.name,
            render: (product) => (
              <>
                <strong>{product.name}</strong>
                {product.activeIngredient && <div className="soft small">{product.activeIngredient}</div>}
                {product.target === 'BRUCELLOSIS' && <div style={{ marginBottom: 6 }}><Badge tone="info">Contra brucelose</Badge></div>}
                {/* Só o que é da fazenda muda; produto do catálogo geral é igual para todos. */}
                {product.own && manages && product.kind === 'VACCINE' && (
                  <Button small aria-label={`Mudar vacina ${product.name}`} onClick={() => onMark(product)}>Mudar vacina</Button>
                )}
              </>
            ),
          },
          { id: 'kind', label: 'Tipo', sort: (product) => label(PRODUCT_KINDS, product.kind), render: (product) => label(PRODUCT_KINDS, product.kind) },
          { id: 'slaughter', label: 'Carência abate', numeric: true, sort: (product) => product.withdrawalSlaughterDays, render: (product) => plural(product.withdrawalSlaughterDays, 'dia', 'dias') },
          { id: 'milk', label: 'Carência leite', numeric: true, sort: (product) => product.withdrawalMilkDays, render: (product) => plural(product.withdrawalMilkDays, 'dia', 'dias') },
          {
            id: 'active',
            label: 'No celular',
            render: (product) => (
              <span className="row" style={{ flexWrap: 'nowrap' }}>
                <Badge tone={product.active ? 'ok' : 'plain'}>{product.active ? 'Aparece' : 'Não aparece'}</Badge>
                {product.own && manages && (
                  <Button
                    small
                    busy={toggle.isPending && toggle.variables?.code === product.code}
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(product)}
                  >
                    {product.active ? 'Desligar' : 'Ligar'}
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />
    </>
  );
}

const DIALOGS: Record<RecordKind, { title: string; done: string; empty: string }> = {
  VACCINATION: { title: 'Registrar aplicação', done: 'Aplicação registrada', empty: 'Nenhum animal na fazenda' },
  TREATMENT: { title: 'Registrar tratamento', done: 'Tratamento registrado', empty: 'Nenhum animal na fazenda' },
  DIAGNOSIS: { title: 'Registrar diagnóstico', done: 'Diagnóstico registrado', empty: 'Nenhum animal na fazenda' },
  QUARANTINE: { title: 'Colocar em quarentena', done: 'Quarentena registrada', empty: 'Nenhum animal fora da quarentena' },
  RELEASE: { title: 'Tirar da quarentena', done: 'Fim da quarentena registrado', empty: 'Nenhum animal em quarentena' },
  EXAM: { title: 'Registrar coleta', done: 'Coleta registrada', empty: 'Nenhum animal na fazenda' },
};

/** Um registro de sanidade para um ou vários animais. Usado também em Exames e no Calendário. */
export function RecordDialog({ kind, animalIds, productRef: initialProduct, onClose }: {
  kind: RecordKind;
  animalIds?: string[];
  productRef?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const products = useProducts();
  const animals = useAnimals();
  const paddocks = usePaddocks();
  const record = useRecord();
  const [batchId] = useState(uuidv7);
  const [productRef, setProductRef] = useState(initialProduct ?? '');
  const [dosage, setDosage] = useState('');
  const [vaccineLot, setVaccineLot] = useState('');
  const [condition, setCondition] = useState('');
  const [reason, setReason] = useState('');
  const [examType, setExamType] = useState('');
  const [lab, setLab] = useState('');
  const [note, setNote] = useState('');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [day, setDay] = useState(today);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(animalIds));
  const [problem, setProblem] = useState('');

  const { title, done, empty } = DIALOGS[kind];
  const applies = kind === 'VACCINATION' || kind === 'TREATMENT';
  const isolation = kind === 'QUARANTINE' || kind === 'RELEASE';
  const eligible = (animal: Animal) => onFarm(animal) &&
    (kind !== 'QUARANTINE' || !animal.quarantined) && (kind !== 'RELEASE' || !!animal.quarantined);
  // Sem resposta do servidor, o reenvio tem de ser idêntico: os ids são reusados pela posição na lista.
  const interrupted = record.error instanceof ApiError && (record.error.status === 0 || record.error.status >= 429);
  const product = products.data?.find((item) => item.code === productRef);
  const release = product && day ? new Date(Date.parse(occurredAt(day)) + product.withdrawalSlaughterDays * DAY_MS).toISOString() : null;

  const payload = () => {
    const extra = { note: note.trim() || undefined, documentId: documentId ?? undefined };
    if (applies) return { productRef, dosage: dosage.trim(), batchId, batchNumber: vaccineLot.trim() || undefined, ...extra };
    if (kind === 'DIAGNOSIS') return { condition: condition.trim(), ...extra };
    if (kind === 'EXAM') return { examType, result: 'PENDING', lab: lab.trim() || undefined, ...extra };
    return { reason: reason.trim() };
  };

  const submit = () => {
    if (record.isPending) return;
    let facts: Fact | Fact[];
    if (interrupted && record.variables) {
      facts = record.variables;
    } else {
      const chosen = (animals.data ?? []).filter((animal) => eligible(animal) && selected.has(animal.animalId));
      const missing = applies && !product ? 'Escolha o produto.'
        : applies && !dosage.trim() ? 'Informe a dose.'
        : kind === 'DIAGNOSIS' && !condition.trim() ? 'Informe a doença ou o problema.'
        : isolation && !reason.trim() ? 'Informe o motivo.'
        : kind === 'EXAM' && !examType ? 'Escolha o exame.'
        : chosen.length === 0 ? 'Escolha ao menos um animal.'
        : '';
      setProblem(missing);
      if (missing) return;
      const when = isolation ? new Date().toISOString() : occurredAt(day);
      facts = chosen.map((animal) => ({ eventType: kind, animalId: animal.animalId, occurredAt: when, payload: payload() }));
    }
    record.mutate(facts, {
      onSuccess: ({ total, refused }) => {
        if (refused.length === 0) {
          toast(`${done} em ${plural(total, 'animal', 'animais')}`);
          onClose();
          return;
        }
        setSelected(new Set(refused.map((item) => item.fact.animalId!)));
        setProblem(`Deu certo em ${number(total - refused.length)} e não deu em ${number(refused.length)}. ${refused[0].message} Só os recusados continuam marcados.`);
      },
    });
  };

  return (
    <Dialog
      title={title}
      wide
      onClose={() => { if (!record.isPending) onClose(); }}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose} disabled={record.isPending}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>{title}</Button>
        </>
      )}
    >
      <div className="form">
        {record.error
          ? (
            <Notice tone="warn">
              {messageOf(record.error)}
              {interrupted && ` Toque em ${title} para terminar de enviar. Nada é gravado duas vezes enquanto esta janela estiver aberta.`}
            </Notice>
          )
          : problem && <Notice tone="warn">{problem}</Notice>}
        <fieldset className="form" disabled={record.isPending || interrupted} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          {applies && (
            <Loaded query={products}>
              {(data) => data.length === 0
                ? <Empty title="Nenhum produto disponível">Cadastre ou ligue um produto antes de registrar.</Empty>
                : (
                  <Field label="Produto">
                    <select required value={productRef} onChange={(event) => setProductRef(event.target.value)}>
                      <option value="">Escolha o produto</option>
                      {data.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
                    </select>
                  </Field>
                )}
            </Loaded>
          )}
          {applies && product && (
            <Notice>
              {product.withdrawalSlaughterDays === 0
                ? 'Sem carência para abate.'
                : `Carne: ${plural(product.withdrawalSlaughterDays, 'dia', 'dias')} de carência. Os animais ficam liberados para abate em ${date(release)}.`}
              {product.withdrawalMilkDays > 0 && ` Leite: ${number(product.withdrawalMilkDays)} ${product.withdrawalMilkDays === 1 ? 'dia' : 'dias'} de carência.`}
            </Notice>
          )}
          {kind === 'DIAGNOSIS' && (
            <Field label="Doença ou problema">
              <input required maxLength={120} value={condition} onChange={(event) => setCondition(event.target.value)} />
            </Field>
          )}
          {isolation && (
            <Field label="Motivo">
              <input required maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
          )}
          {kind === 'EXAM' && (
            <div className="form-row">
              <Field label="Exame">
                <select required value={examType} onChange={(event) => setExamType(event.target.value)}>
                  <option value="">Escolha o exame</option>
                  {Object.entries(EXAM_TYPES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                </select>
              </Field>
              <Field label="Laboratório" hint="Se souber">
                <input maxLength={120} value={lab} onChange={(event) => setLab(event.target.value)} />
              </Field>
            </div>
          )}
          {!isolation && (
            <div className="form-row">
              {applies && (
                <Field label="Dose">
                  <input required maxLength={40} value={dosage} onChange={(event) => setDosage(event.target.value)} />
                </Field>
              )}
              {kind === 'VACCINATION' && (
                <Field label="Lote da vacina" hint="Está no frasco">
                  <input maxLength={40} value={vaccineLot} onChange={(event) => setVaccineLot(event.target.value)} />
                </Field>
              )}
              <Field label={kind === 'EXAM' ? 'Dia da coleta' : applies ? 'Dia da aplicação' : 'Dia'}>
                <input type="date" required max={today()} value={day} onChange={(event) => setDay(event.target.value)} />
              </Field>
            </div>
          )}
          {!isolation && kind !== 'VACCINATION' && (
            <Field label="Observação" hint="Se quiser">
              <input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} />
            </Field>
          )}
          {kind === 'TREATMENT' && <DocumentField label="Receita" documentClass="PRESCRIPTION" value={documentId} onChange={setDocumentId} />}
          {kind === 'DIAGNOSIS' && <DocumentField label="Atestado" documentClass="HEALTH_CERTIFICATE" value={documentId} onChange={setDocumentId} />}
          <div onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault(); }}>
            <Loaded query={animals}>
              {(herd) => (
                <Loaded query={paddocks}>
                  {(places) => {
                    const available = herd.filter(eligible);
                    return available.length === 0
                      ? <Empty title={empty} />
                      : <AnimalPicker animals={available} paddocks={places} selected={selected} onChange={setSelected} />;
                  }}
                </Loaded>
              )}
            </Loaded>
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

function BrucellosisCheck({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div>
      <label className="check">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        Esta vacina é contra brucelose
      </label>
      <p className="soft small">É isso que faz o app listar as bezerras que precisam tomar.</p>
    </div>
  );
}

/** Depois de cadastrado, só se muda para que a vacina serve: a carência fica como está. */
function TargetDialog({ product, onClose }: { product: Product; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [brucellosis, setBrucellosis] = useState(product.target === 'BRUCELLOSIS');
  const save = useMutation({
    mutationFn: () => send('PATCH', `/catalog/vet-products/${encodeURIComponent(product.code)}`, {
      active: product.active,
      target: brucellosis ? 'BRUCELLOSIS' : null,
    }),
    onSuccess: () => {
      // A data da dose de cada animal depende da marcação.
      for (const key of ['products', 'animals', 'audit']) void client.invalidateQueries({ queryKey: [key] });
      toast('Vacina salva');
      onClose();
    },
  });
  return (
    <Dialog
      title="Mudar vacina"
      onClose={onClose}
      onSubmit={() => { if (!save.isPending) save.mutate(); }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>Salvar vacina</Button>
        </>
      )}
    >
      <div className="form">
        {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
        <p className="break"><strong>{product.name}</strong></p>
        <BrucellosisCheck checked={brucellosis} onChange={setBrucellosis} />
      </div>
    </Dialog>
  );
}

function ProductDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Product['kind'] | ''>('');
  const [ingredient, setIngredient] = useState('');
  const [slaughter, setSlaughter] = useState('');
  const [milk, setMilk] = useState('');
  const [brucellosis, setBrucellosis] = useState(false);
  const [missingKind, setMissingKind] = useState(false);
  const create = useMutation({
    mutationFn: () => send('POST', '/catalog/vet-products', {
      name: name.trim(),
      kind,
      activeIngredient: ingredient.trim() || undefined,
      withdrawalSlaughterDays: Number(slaughter),
      withdrawalMilkDays: Number(milk),
      ...(kind === 'VACCINE' && brucellosis && { target: 'BRUCELLOSIS' }),
    }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['products'] });
      toast('Produto cadastrado');
      onClose();
    },
  });
  return (
    <Dialog
      title="Cadastrar produto"
      onClose={onClose}
      onSubmit={() => {
        setMissingKind(!kind);
        if (kind && !create.isPending) create.mutate();
      }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>Cadastrar produto</Button>
        </>
      )}
    >
      <div className="form">
        {create.error && <Notice tone="warn">{messageOf(create.error)}</Notice>}
        {missingKind && !kind && <Notice tone="warn">Escolha o tipo do produto.</Notice>}
        <Field label="Nome">
          <input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Choice
          label="Tipo"
          value={kind}
          options={Object.entries(PRODUCT_KINDS).map(([value, text]) => ({ value: value as Product['kind'], label: text }))}
          onChange={setKind}
        />
        {kind === 'VACCINE' && <BrucellosisCheck checked={brucellosis} onChange={setBrucellosis} />}
        <Field label="Princípio ativo" hint="Se souber">
          <input maxLength={120} value={ingredient} onChange={(event) => setIngredient(event.target.value)} />
        </Field>
        <div className="form-row">
          <Field label="Carência para abate, em dias">
            <input type="number" inputMode="numeric" required min={0} max={365} step={1} value={slaughter} onChange={(event) => setSlaughter(event.target.value)} />
          </Field>
          <Field label="Carência para leite, em dias">
            <input type="number" inputMode="numeric" required min={0} max={365} step={1} value={milk} onChange={(event) => setMilk(event.target.value)} />
          </Field>
        </div>
        <Notice>Confira a carência na bula. Ela não pode ser mudada depois. Use 0 se não houver.</Notice>
      </div>
    </Dialog>
  );
}
