import './invoice.css';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Eye, EyeOff, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { get, saveBlob, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, NONE, plural } from '../lib/format';
import {
  DIRECTIONS, emptyInvoice, emptyItem, fillFrom, itemTotal, keyProblem, MAX_ITEMS, money, summaryXml, totals,
  type Invoice, type Item,
} from '../lib/invoice';
import { useLeaveGuard } from '../lib/leave';
import { useShipments } from '../lib/queries';
import { Danfe } from '../ui/danfe';
import { Button, Card, Dialog, Empty, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { Picker } from '../ui/picker';

export type Draft = {
  id: string; shipmentId: string | null; data: Invoice; destinationName: string | null;
  updatedAt: string; updatedByName: string;
};

/** Os mesmos da API (documents/invoices.controller.ts). */
export const INVOICE_WRITERS = ['PROD', 'TECN', 'ADMO'];

const REGIMES = ['Simples Nacional', 'Simples Nacional, excesso de sublimite', 'Regime normal', 'MEI'];
const FREIGHT = [
  'Por conta do remetente', 'Por conta do destinatário', 'Por conta de terceiros',
  'Próprio do remetente', 'Próprio do destinatário', 'Sem transporte',
];

const prefill = async (shipmentId: string | null) =>
  (await get<{ data: Invoice }>(`/invoices/prefill${shipmentId ? `?shipmentId=${shipmentId}` : ''}`)).data;

type Tab = 'form' | 'danfe' | 'xml';

export function InvoiceDraftPage() {
  const { draftId } = useParams();
  const [search] = useSearchParams();
  const { hasRole } = useAuth();
  const isNew = draftId === 'nova';
  const from = isNew ? search.get('embarque') : null;
  // Fica aqui para salvar um rascunho novo não jogar a pessoa de volta ao formulário.
  const [tab, setTab] = useState<Tab>('form');
  const query = useQuery({
    queryKey: ['invoice-draft', draftId, from],
    queryFn: async (): Promise<Pick<Draft, 'shipmentId' | 'data' | 'destinationName'>> => (isNew
      ? { shipmentId: from, data: await prefill(from), destinationName: null }
      : (await get<{ data: Draft }>(`/invoices/drafts/${draftId}`)).data),
    enabled: !isNew || hasRole(...INVOICE_WRITERS),
    // O formulário copia o que chegou uma vez; buscar de novo não pode passar por cima.
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (isNew && !hasRole(...INVOICE_WRITERS)) {
    return (
      <Empty title="Seu papel só consulta" action={<Link className="btn" to="/nota-fiscal">Voltar às notas</Link>}>
        Quem monta rascunho é o produtor, o técnico ou o administrador.
      </Empty>
    );
  }
  return (
    <Loaded query={query}>
      {(draft) => <Editor key={draftId} id={isNew ? null : draftId!} initial={draft} tab={tab} setTab={setTab} />}
    </Loaded>
  );
}

function Editor({ id, initial, tab, setTab }: {
  id: string | null;
  initial: Pick<Draft, 'shipmentId' | 'data' | 'destinationName'>;
  tab: Tab;
  setTab: (tab: Tab) => void;
}) {
  const { user, hasRole } = useAuth();
  const canWrite = hasRole(...INVOICE_WRITERS);
  const toast = useToast();
  const navigate = useNavigate();
  const client = useQueryClient();
  const shipments = useShipments();
  const [data, setData] = useState<Invoice>(() => ({ ...emptyInvoice(), ...initial.data }));
  const [shipmentId, setShipment] = useState(initial.shipmentId);
  const [saved, setSaved] = useState(() => JSON.stringify([initial.shipmentId, { ...emptyInvoice(), ...initial.data }]));
  const [hidden, setHidden] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  /** A troca de embarque manteve itens já mexidos: eles podem ser do embarque anterior. */
  const [checkItems, setCheckItems] = useState(false);
  const dirty = JSON.stringify([shipmentId, data]) !== saved;
  const guard = useLeaveGuard(dirty, (path) => path.startsWith('/nota-fiscal/rascunho/'));

  const save = useMutation({
    mutationFn: () => send<{ data: Draft }>(id ? 'PATCH' : 'POST', `/invoices/drafts${id ? `/${id}` : ''}`,
      { shipmentId, data }),
    onSuccess: ({ data: draft }) => {
      setData(draft.data);
      setSaved(JSON.stringify([draft.shipmentId, draft.data]));
      void client.invalidateQueries({ queryKey: ['invoice-drafts'] });
      toast('Rascunho salvo.');
      if (!id) navigate(`/nota-fiscal/rascunho/${draft.id}`, { replace: true });
    },
  });
  const discard = useMutation({
    mutationFn: () => send('DELETE', `/invoices/drafts/${id}`),
    onSuccess: () => {
      setSaved(JSON.stringify([shipmentId, data]));
      void client.invalidateQueries({ queryKey: ['invoice-drafts'] });
      toast('Rascunho excluído.');
      // Sem o atraso, a guarda ainda veria a mudança não salva.
      setTimeout(() => navigate('/nota-fiscal?aba=rascunhos'));
    },
  });
  const fill = useMutation({
    mutationFn: async (next: string | null) => ({
      next,
      fresh: await prefill(next),
      // Embarque cancelado não responde mais: aí só se preenche o que está vazio.
      old: await prefill(shipmentId).catch(() => emptyInvoice()),
    }),
    onSuccess: ({ next, fresh, old }) => {
      setShipment(next);
      const filledIn = fillFrom(data, fresh, old);
      setCheckItems(fresh.items.length > 0 && JSON.stringify(filledIn.items) !== JSON.stringify(fresh.items));
      setData(filledIn);
    },
    onError: (error) => toast(messageOf(error)),
  });

  const trips = (shipments.data ?? []).filter((trip) =>
    trip.originPropertyId === user.propertyId && trip.status !== 'CANCELLED');
  const options = [
    { value: '', label: 'Sem embarque' },
    ...trips.map((trip) => ({
      value: trip.shipmentId,
      label: [
        trip.destinationName ?? 'Sem destino',
        trip.dispatchedAt ? date(trip.dispatchedAt) : 'em preparo',
        plural(trip.animalCount, 'animal', 'animais'),
      ].join(' · '),
    })),
  ];
  if (shipmentId && !trips.some((trip) => trip.shipmentId === shipmentId)) {
    options.push({ value: shipmentId, label: initial.destinationName ?? 'Embarque de outra fazenda' });
  }

  const xml = () => summaryXml(data);
  const problem = save.error ?? discard.error;

  return (
    <div className="nf">
      <Link className="nf-back" to="/nota-fiscal"><ArrowLeft size={18} aria-hidden />Notas fiscais</Link>
      <PageHead
        title="Rascunho de nota"
        actions={(
          <>
            {canWrite && (
              <Button variant="primary" icon={Save} busy={save.isPending} disabled={!!id && !dirty} onClick={() => save.mutate()}>
                Salvar rascunho
              </Button>
            )}
            <Button icon={Printer} onClick={() => window.print()}>Imprimir ou PDF</Button>
            <Button className="nf-wide-only" icon={hidden ? Eye : EyeOff} onClick={() => setHidden(!hidden)}>
              {hidden ? 'Mostrar prévia' : 'Ocultar prévia'}
            </Button>
            {canWrite && id && <Button icon={Trash2} onClick={() => setDiscarding(true)}>Excluir rascunho</Button>}
          </>
        )}
      >
        {!canWrite ? 'Seu papel só consulta este rascunho.' : dirty ? 'Há mudanças sem salvar.' : id ? 'Tudo salvo.' : 'Ainda não foi salvo.'}
      </PageHead>

      <div className="stack">
        <Notice tone="warn">
          <strong>Sem validade fiscal.</strong> Este sistema não emite nota: a folha e o XML servem só para conferir os
          dados antes de emitir em outro lugar. O rascunho não conta como a nota do embarque.
        </Notice>
        {problem && <Notice tone="warn">{messageOf(problem)}</Notice>}

        <div className={`nf-work ${hidden ? 'nf-solo' : ''}`} data-tab={tab}>
          <div className="tabs nf-tabs" role="tablist">
            {([['form', 'Dados'], ['danfe', 'DANFE'], ['xml', 'XML']] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" data-for={key} aria-selected={tab === key} onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
          </div>

          <div className="nf-form stack">
            <Card title="Embarque">
              <div className="stack">
                <div className="field">
                  <span>Preencher pelo embarque</span>
                  <Picker
                    label="Embarque" value={shipmentId ?? ''} options={options}
                    onChange={(value) => { if (canWrite && !save.isPending) fill.mutate(value || null); }}
                  />
                  <small>Só entra o que o sistema sabe e o que você ainda não escreveu. O resto fica em branco.</small>
                </div>
                {checkItems && (
                  <Notice tone="warn">Os itens já escritos ficaram como estavam. Confira se são deste embarque.</Notice>
                )}
              </div>
            </Card>
            <fieldset className="stack nf-fields" disabled={!canWrite || fill.isPending || save.isPending}>
              <Form data={data} onChange={setData} />
            </fieldset>
          </div>

          <div className="nf-preview">
            <div className="nf-preview-head">
              <span className="soft small">Prévia montada na hora</span>
              <Button
                small icon={Download}
                onClick={() => saveBlob(new Blob([xml()], { type: 'application/xml' }), 'rascunho-sem-validade-fiscal.xml')}
              >
                Baixar XML
              </Button>
            </div>
            <div className="nf-sheet"><Danfe invoice={data} /></div>
            <pre className="nf-xml mono" tabIndex={0} aria-label="Resumo em XML, sem validade fiscal">{tab === 'xml' ? xml() : ''}</pre>
          </div>
        </div>
      </div>

      {/* Fora da página, para sair no papel só a folha, de qualquer aba. */}
      {createPortal(<div className="nf-print"><Danfe invoice={data} /></div>, document.body)}

      {discarding && (
        <Dialog
          title="Excluir rascunho?" onClose={() => setDiscarding(false)}
          footer={<Button variant="danger" busy={discard.isPending} onClick={() => discard.mutate()}>Excluir rascunho</Button>}
        >
          <p>O rascunho sai da lista. Nenhuma nota guardada muda.</p>
        </Dialog>
      )}
      {guard.asking && (
        <Dialog
          title="Sair sem salvar?" onClose={guard.stay}
          footer={(
            <>
              <Button variant="primary" onClick={guard.stay}>Continuar no rascunho</Button>
              <Button onClick={guard.leave}>Sair sem salvar</Button>
            </>
          )}
        >
          <p>O que você mudou neste rascunho vai se perder.</p>
        </Dialog>
      )}
    </div>
  );
}

function Input({ label, value, onChange, max, hint, mode, type, wide }: {
  label: string; value: string; onChange: (value: string) => void; max?: number; hint?: ReactNode;
  mode?: 'numeric' | 'decimal' | 'tel'; type?: 'date'; wide?: boolean;
}) {
  return (
    <label className={`field ${wide ? 'nf-full' : ''}`}>
      <span>{label}</span>
      <input type={type ?? 'text'} value={value} maxLength={max} inputMode={mode} onChange={(event) => onChange(event.target.value)} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

function Select({ label, value, options, onChange }: {
  label: string; value: string; options: [string, string][]; onChange: (value: string) => void;
}) {
  return (
    <div className="field">
      <span>{label}</span>
      <Picker
        label={label} value={value} onChange={onChange}
        options={[{ value: '', label: 'Não informado' }, ...options.map(([key, text]) => ({ value: key, label: text }))]}
      />
    </div>
  );
}

const same = (values: string[]): [string, string][] => values.map((value) => [value, value]);

type Group = 'issuer' | 'recipient' | 'totals' | 'transport';

function Form({ data, onChange }: { data: Invoice; onChange: (change: (current: Invoice) => Invoice) => void }) {
  const set = (key: 'number' | 'series' | 'issuedOn' | 'leftOn' | 'direction' | 'operation' | 'accessKey' | 'notes') =>
    (value: string) => onChange((current) => ({ ...current, [key]: value }));
  const of = <G extends Group>(group: G) => (key: keyof Invoice[G]) => ({
    value: data[group][key] as string,
    onChange: (value: string) => onChange((current) => ({ ...current, [group]: { ...current[group], [key]: value } })),
  });
  const issuer = of('issuer');
  const recipient = of('recipient');
  const taxes = of('totals');
  const transport = of('transport');
  const setItem = (index: number, key: keyof Item, value: string) => onChange((current) => ({
    ...current, items: current.items.map((item, at) => (at === index ? { ...item, [key]: value } : item)),
  }));
  const sum = totals(data);
  const wrongKey = keyProblem(data.accessKey);

  return (
    <>
      <Card title="Nota">
        <div className="nf-grid">
          <Input label="Número" value={data.number} onChange={set('number')} max={9} mode="numeric" />
          <Input label="Série" value={data.series} onChange={set('series')} max={3} mode="numeric" />
          <Input label="Data de emissão" type="date" value={data.issuedOn} onChange={set('issuedOn')} />
          <Input label="Data de saída" type="date" value={data.leftOn} onChange={set('leftOn')} />
          <Select label="Tipo de operação" value={data.direction} options={Object.entries(DIRECTIONS)} onChange={set('direction')} />
          <Input label="Natureza da operação" value={data.operation} onChange={set('operation')} max={60} />
          <Input
            wide label="Chave de acesso (se já tiver)" value={data.accessKey} onChange={set('accessKey')} max={60}
            hint={wrongKey ? <span className="nf-wrong" role="alert">{wrongKey}</span> : '44 posições. O sistema não cria chave.'}
          />
        </div>
      </Card>

      <Card title="Emitente">
        <div className="nf-grid">
          <Input wide label="Razão social" {...issuer('name')} max={120} />
          <Input label="CNPJ" {...issuer('cnpj')} max={18} hint="O sistema não guarda CPF." />
          <Input label="Inscrição estadual" {...issuer('ie')} max={20} />
          <Input label="IE do substituto" {...issuer('ieSt')} max={20} />
          <Select label="Regime tributário" value={data.issuer.regime} options={same(REGIMES)} onChange={issuer('regime').onChange} />
          <Input wide label="Endereço" {...issuer('address')} max={200} />
          <Input label="Município" {...issuer('city')} max={80} />
          <Input label="UF" {...issuer('uf')} max={2} />
          <Input label="CEP" {...issuer('zip')} max={9} mode="numeric" />
          <Input label="Telefone" {...issuer('phone')} max={20} mode="tel" />
        </div>
      </Card>

      <Card title="Destinatário">
        <div className="nf-grid">
          <Input wide label="Nome ou razão social" {...recipient('name')} max={120} />
          <Input label="CNPJ" {...recipient('cnpj')} max={18} />
          <Input label="Inscrição estadual" {...recipient('ie')} max={20} />
          <Input wide label="Endereço" {...recipient('address')} max={200} />
          <Input label="Bairro" {...recipient('district')} max={80} />
          <Input label="Município" {...recipient('city')} max={80} />
          <Input label="UF" {...recipient('uf')} max={2} />
          <Input label="CEP" {...recipient('zip')} max={9} mode="numeric" />
          <Input label="Telefone" {...recipient('phone')} max={20} mode="tel" />
        </div>
      </Card>

      <Card title="Itens">
        <div className="stack">
          {!data.items.length && <p className="soft">Nenhum item. Escolha um embarque ou inclua à mão.</p>}
          {data.items.map((item, index) => {
            const total = itemTotal(item);
            const field = (key: keyof Item) => ({ value: item[key], onChange: (value: string) => setItem(index, key, value) });
            return (
              <div key={index} className="nf-item">
                <div className="row">
                  <strong>Item {index + 1}</strong>
                  <span className="soft small">Total: {total === null ? NONE : `R$ ${money(total)}`}</span>
                  <Button
                    small variant="quiet" icon={Trash2}
                    onClick={() => onChange((current) => ({ ...current, items: current.items.filter((_, at) => at !== index) }))}
                  >
                    Tirar item
                  </Button>
                </div>
                <div className="nf-grid">
                  <Input wide label="Descrição" {...field('description')} max={120} />
                  <Input label="Quantidade" {...field('quantity')} max={16} mode="decimal" />
                  <Input label="Unidade" {...field('unit')} max={6} />
                  <Input label="Valor unitário (R$)" {...field('price')} max={16} mode="decimal" />
                  <Input label="Código" {...field('code')} max={20} />
                  <Input label="NCM" {...field('ncm')} max={10} mode="numeric" />
                  <Input label="CFOP" {...field('cfop')} max={5} mode="numeric" />
                  <Input label="CST" {...field('cst')} max={4} mode="numeric" />
                </div>
              </div>
            );
          })}
          <div>
            <Button
              icon={Plus} disabled={data.items.length >= MAX_ITEMS}
              onClick={() => onChange((current) => ({ ...current, items: [...current.items, emptyItem()] }))}
            >
              Incluir item
            </Button>
          </div>
        </div>
      </Card>

      <Card title="Valores e impostos">
        <div className="nf-grid">
          <Input label="Base do ICMS (R$)" {...taxes('icmsBase')} max={16} mode="decimal" />
          <Input label="Valor do ICMS (R$)" {...taxes('icms')} max={16} mode="decimal" />
          <Input label="IPI (R$)" {...taxes('ipi')} max={16} mode="decimal" />
          <Input label="Frete (R$)" {...taxes('freight')} max={16} mode="decimal" />
          <Input label="Seguro (R$)" {...taxes('insurance')} max={16} mode="decimal" />
          <Input label="Desconto (R$)" {...taxes('discount')} max={16} mode="decimal" />
          <Input label="Outras despesas (R$)" {...taxes('other')} max={16} mode="decimal" />
        </div>
        <dl className="nf-sum">
          <div><dt>Produtos</dt><dd>{sum.products === null ? NONE : `R$ ${money(sum.products)}`}</dd></div>
          <div><dt>Total da nota</dt><dd>{sum.invoice === null ? NONE : `R$ ${money(sum.invoice)}`}</dd></div>
        </dl>
        {sum.invoice === null && <p className="soft small">O total aparece quando todos os itens têm quantidade e valor.</p>}
      </Card>

      <Card title="Transporte">
        <div className="nf-grid">
          <Select label="Frete por conta" value={data.transport.mode} options={same(FREIGHT)} onChange={transport('mode').onChange} />
          <Input label="Transportador" {...transport('carrier')} max={120} />
          <Input label="CNPJ do transportador" {...transport('cnpj')} max={18} />
          <Input label="Placa" {...transport('plate')} max={8} />
          <Input label="UF da placa" {...transport('uf')} max={2} />
          <Input label="Quantidade de volumes" {...transport('volumes')} max={10} mode="numeric" />
          <Input label="Espécie" {...transport('kind')} max={40} />
          <Input label="Peso bruto (kg)" {...transport('grossKg')} max={12} mode="decimal" />
          <Input label="Peso líquido (kg)" {...transport('netKg')} max={12} mode="decimal" hint="Do embarque vem a soma das últimas pesagens." />
        </div>
      </Card>

      <Card title="Dados adicionais">
        <label className="field">
          <span>Informações complementares</span>
          <textarea value={data.notes} maxLength={2000} rows={5} onChange={(event) => set('notes')(event.target.value)} />
        </label>
      </Card>
    </>
  );
}
