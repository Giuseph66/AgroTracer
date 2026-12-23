import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, CloudOff, LoaderCircle, Trash2, FileText } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { get, send } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { number } from '../../lib/format';
import { label, PARTNER_KINDS, PURPOSES, SHIPMENT_STATUS } from '../../lib/labels';
import { usePartners } from '../../lib/queries';
import type { ShipmentDetail } from '../../lib/types';
import { Badge, Button, Card, Choice, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../../ui/kit';
import { useDraft, type Draft } from './draft';
import { AnimalsPanel, DeparturePanel, GtaPanel, InvoicePanel, LoadingPanel, TruckPanel } from './panels';
import { FarmSearch, statusTone } from './parts';
import { PrintCard } from './print';
import { currentStep, STEPS, Trail, type StepKey } from './trail';
import { Trip, TripActions } from './trip';

const PANELS = {
  ANIMALS: AnimalsPanel, TRUCK: TruckPanel, GTA: GtaPanel, INVOICE: InvoicePanel, LOADED: LoadingPanel, DEPARTED: DeparturePanel,
};

/** Um embarque na tela inteira: a pasta enquanto prepara, a viagem depois que sai. */
export function ShipmentPage({ shipmentId }: { shipmentId: string }) {
  const query = useQuery({
    queryKey: ['shipments', shipmentId],
    queryFn: () => get<ShipmentDetail>(`/shipments/${shipmentId}`),
  });
  return (
    <>
      <Link className="folder-back" to="/embarques"><ArrowLeft size={18} aria-hidden />Todos os embarques</Link>
      <Loaded query={query}>{(shipment) => <Opened shipment={shipment} />}</Loaded>
    </>
  );
}

function Opened({ shipment }: { shipment: ShipmentDetail }) {
  const { user, canRecord, can, sees } = useAuth();
  const draft = useDraft(shipment.shipmentId);
  const [chosen, setChosen] = useState<StepKey | null>(null);
  const [opened] = useState(() => shipment.steps.length ? currentStep(shipment.steps) : null);
  const preparing = shipment.status === 'DRAFT';
  const editing = preparing && shipment.originPropertyId === user.propertyId && canRecord('SHIPMENT_DISPATCHED');
  // A etapa aberta não troca sozinha: quem está trabalhando nela decide a hora.
  const selected = chosen ?? opened ?? 'ANIMALS';
  const never = shipment.status === 'CANCELLED' && !shipment.dispatchedAt;

  if (never) {
    return (
      <>
        <PageHead title="Pasta descartada" />
        <Card><Empty title="Esta pasta foi descartada">Os animais continuaram na fazenda e a guia ficou livre para outro embarque.</Empty></Card>
      </>
    );
  }

  const choose = (key: StepKey) => {
    setChosen(key);
    // Quem veio do botão lá embaixo volta para ver o caminhão andar e a etapa começar.
    const road = document.getElementById('estrada');
    if (road && road.getBoundingClientRect().top < 0) road.scrollIntoView({ block: 'start' });
  };

  // Folha para quem compra: só a fazenda de onde o gado sai.
  const sheet = shipment.originPropertyId === user.propertyId && can('reports.export') && sees('REPORTS')
    && <Link className="btn" to={`/relatorios?relatorio=packer&embarque=${shipment.shipmentId}`}><FileText size={18} aria-hidden />Folha para o frigorífico</Link>;

  return (
    <>
      <PageHead
        title={shipment.destinationName ? `Embarque para ${shipment.destinationName}` : 'Embarque sem destino ainda'}
        actions={editing
          ? <><SaveState draft={draft} />{sheet}<Discard shipment={shipment} draft={draft} /></>
          : <>{sheet}{!preparing && <TripActions shipment={shipment} />}</>}
      >
        {!preparing && <Badge tone={statusTone(shipment.status)}>{label(SHIPMENT_STATUS, shipment.status)}</Badge>}
        {!preparing && shipment.late && <Badge tone="warn">Atrasado</Badge>}
        {preparing && <Badge tone="tag">Em preparo</Badge>}
        <span>Sai de {shipment.originName}</span>
      </PageHead>
      <div className="stack">
        {shipment.steps.length > 0 && (
          <section className="card folder-road" id="estrada" data-guia="embarque-etapas" aria-label="Etapas do embarque">
            <Trail steps={shipment.steps} selected={editing ? selected : undefined} onSelect={editing ? choose : undefined} />
          </section>
        )}
        {editing
          ? <Preparing shipment={shipment} draft={draft} selected={selected} onSelect={choose} />
          : (
            <>
              {preparing && <Notice>Esta pasta ainda está em preparo. Quem registra a saída é a pessoa da fazenda que cuida dos embarques.</Notice>}
              <Trip shipment={shipment} />
            </>
          )}
      </div>
    </>
  );
}

function Preparing({ shipment, draft, selected, onSelect }: {
  shipment: ShipmentDetail;
  draft: Draft;
  selected: StepKey;
  onSelect: (key: StepKey) => void;
}) {
  const index = shipment.steps.findIndex((step) => step.key === selected);
  const step = shipment.steps[index]!;
  const next = shipment.steps[index + 1];
  const Panel = PANELS[selected];
  // Só muda de lugar na troca de etapa: o cartão não pode pular debaixo do dedo.
  const planned = !!shipment.purpose && !!shipment.destinationName;
  const [settled, setSettled] = useState({ selected, planned });
  if (settled.selected !== selected) setSettled({ selected, planned });

  return (
    <div className="folder-desk">
      <section className="card folder-work" aria-label={STEPS[selected].name}>
        <div className="card-head">
          <h2>{STEPS[selected].name}</h2>
          {selected !== 'DEPARTED' && (
            <Badge tone={step.done ? 'ok' : step.required ? 'warn' : 'plain'} icon={step.done ? Check : undefined}>
              {step.done ? 'Pronto' : step.optional ? 'Não é preciso' : step.required ? 'Precisa para sair' : 'Falta'}
            </Badge>
          )}
        </div>
        <div className="card-body">
          {draft.refused && <div className="folder-refused"><Notice tone="warn">{draft.refused}</Notice></div>}
          <Panel key={selected} shipment={shipment} step={step} draft={draft} />
          {next && (
            <div className="folder-next">
              <Button variant={step.done ? 'primary' : undefined} onClick={() => onSelect(next.key)}>
                Próxima etapa: {STEPS[next.key].name}<ArrowRight size={18} aria-hidden />
              </Button>
            </div>
          )}
        </div>
      </section>
      <div className={`stack folder-side ${settled.planned ? '' : 'pending'}`}>
        <Plan shipment={shipment} draft={draft} selected={selected} />
        <PrintCard shipment={shipment} onCheck={selected === 'LOADED' ? undefined : () => onSelect('LOADED')} />
      </div>
    </div>
  );
}

function Plan({ shipment, draft, selected }: { shipment: ShipmentDetail; draft: Draft; selected: StepKey }) {
  const complete = !!shipment.purpose && !!shipment.destinationName;
  const [open, setOpen] = useState(!complete);
  // Foi para outra etapa com tudo escolhido: recolhe e deixa só o resumo.
  const ready = useRef(complete);
  ready.current = complete;
  useEffect(() => { if (ready.current) setOpen(false); }, [selected]);
  const partners = usePartners();
  const now = { ...shipment, ...draft.local };
  const [kind, setKind] = useState<'farm' | 'partner'>(shipment.destinationPropertyId ? 'farm' : 'partner');
  const [searching, setSearching] = useState(!shipment.destinationPropertyId);
  const place = [shipment.destinationMunicipality, shipment.destinationUf].filter(Boolean).join('/');

  if (!open) {
    return (
      <Card title="Para onde vai" action={<Button small onClick={() => setOpen(true)}>Mudar</Button>}>
        <strong className="break">{shipment.destinationName}</strong>
        <p className="soft">{[place, label(PURPOSES, now.purpose)].filter(Boolean).join(', ')}</p>
      </Card>
    );
  }
  return (
    <Card title="Para onde vai" action={complete && <Button small icon={Check} onClick={() => setOpen(false)}>Concluir</Button>}>
      <div className="form">
        <Choice
          label="Quem recebe"
          value={kind}
          options={[{ value: 'partner', label: 'Frigorífico, leilão ou outro' }, { value: 'farm', label: 'Fazenda do sistema' }]}
          onChange={setKind}
        />
        {kind === 'partner' ? (
          <Loaded query={partners}>
            {(list) => {
              const options = list.filter((item) => item.kind !== 'CARRIER');
              const chosen = now.destinationPartnerId;
              return options.length === 0 && !chosen
                ? <Notice>Nenhum destino cadastrado. <Link to="/parceiros">Cadastrar parceiro</Link></Notice>
                : (
                  <Field label="Destino">
                    <select value={chosen ?? ''} onChange={(event) =>
                      draft.save({ destinationPartnerId: event.target.value || null, destinationPropertyId: null })}>
                      <option value="">Escolha</option>
                      {chosen && !options.some((item) => item.id === chosen) && <option value={chosen}>{shipment.destinationName ?? 'Escolhido antes'}</option>}
                      {options.map((item) => <option key={item.id} value={item.id}>{item.name} ({label(PARTNER_KINDS, item.kind)})</option>)}
                    </select>
                  </Field>
                );
            }}
          </Loaded>
        ) : now.destinationPropertyId && !searching ? (
          <div className="field">
            <span>Destino</span>
            <div className="row">
              <span className="break" style={{ flex: 1, minWidth: 0 }}>
                {shipment.destinationPropertyId === now.destinationPropertyId ? <><strong>{shipment.destinationName}</strong> <span className="soft">{place}</span></> : 'Salvando…'}
              </span>
              <Button small onClick={() => setSearching(true)}>Trocar destino</Button>
            </div>
          </div>
        ) : (
          <FarmSearch onChoose={(farm) => {
            setSearching(false);
            draft.save({ destinationPropertyId: farm.id, destinationPartnerId: null });
          }} />
        )}
        <Choice
          label="Finalidade"
          value={now.purpose ?? ''}
          options={Object.entries(PURPOSES).map(([value, text]) => ({ value, label: text }))}
          onChange={(purpose) => draft.save({ purpose })}
        />
      </div>
    </Card>
  );
}

/** Quem monta a pasta precisa saber que pode fechar a tela. */
function SaveState({ draft }: { draft: Draft }) {
  let content: ReactNode = <><Check size={16} aria-hidden />Tudo salvo</>;
  if (draft.failed) {
    content = <><CloudOff size={16} aria-hidden />Ainda não salvou. <button type="button" className="link" onClick={() => void draft.flush().catch(() => {})}>Tentar de novo</button></>;
  } else if (draft.waiting) content = <><LoaderCircle size={16} className="spin" aria-hidden />Salvando…</>;
  return <span className={`folder-saved ${draft.failed ? 'failed' : ''}`} role="status" title={draft.failed || undefined}>{content}</span>;
}

function Discard({ shipment, draft }: { shipment: ShipmentDetail; draft: Draft }) {
  const [asking, setAsking] = useState(false);
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const discard = useMutation({
    mutationFn: () => {
      draft.forget();
      return send('DELETE', `/shipments/drafts/${shipment.shipmentId}`);
    },
    onSuccess: () => {
      toast('Pasta descartada.');
      navigate('/embarques', { replace: true });
      void client.invalidateQueries();
    },
  });
  return (
    <>
      <Button icon={Trash2} onClick={() => setAsking(true)}>Descartar pasta</Button>
      {asking && (
        <Dialog
          title="Descartar esta pasta?"
          onClose={() => setAsking(false)}
          footer={(
            <>
              <Button onClick={() => setAsking(false)}>Continuar montando</Button>
              <Button variant="danger" icon={Trash2} busy={discard.isPending} onClick={() => discard.mutate()}>Descartar pasta</Button>
            </>
          )}
        >
          <div className="stack">
            {discard.error && <Notice tone="warn">{messageOf(discard.error)}</Notice>}
            <p>
              {shipment.animals.length === 0 ? 'Nada muda no rebanho.'
                : `${shipment.animals.length === 1 ? 'O animal continua' : `Os ${number(shipment.animals.length)} animais continuam`} na fazenda, sem nenhuma mudança.`}
              {shipment.gtaNumber && ` A GTA ${shipment.gtaNumber} fica livre para outro embarque.`} Não dá para reabrir a pasta depois.
            </p>
          </div>
        </Dialog>
      )}
    </>
  );
}
