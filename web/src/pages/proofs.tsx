import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { ApiError, get } from '../lib/api';
import { dateTime, NONE, number } from '../lib/format';
import { EVENTS, label } from '../lib/labels';
import type { Anchor } from '../lib/types';
import { DataTable } from '../ui/table';
import { Badge, Button, Card, Code, EarTag, Empty, Field, Loaded, Notice, PageHead } from '../ui/kit';

type Mode = 'real' | 'simulated' | undefined;

type Summary = {
  data: { status: Anchor['status']; count: number }[];
  network: { mode: 'real' | 'simulated'; expectedOrgs: string[]; confirmed: number };
};

type Coverage = {
  data: {
    animalId: string;
    officialAnimalId: string | null;
    visualTagNumber: string | null;
    eventCount: number;
    currentFabricEventCount: number;
    registrationStatus: 'CURRENT_FABRIC' | 'OTHER_OR_SIMULATED' | 'NO_REGISTER_EVENT';
    lastEventType: string | null;
    lastEventAt: string | null;
  }[];
  summary: {
    animals: number;
    withCurrentFabricEvent: number;
    registeredOnCurrentFabric: number;
    notRegisteredOnCurrentFabric: number;
  };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// "Comprovado" só vale com rede real e endossada pelas organizações atuais.
function Situation({ anchor, mode }: { anchor: Anchor; mode: Mode }) {
  if (anchor.status === 'PENDING') return <Badge>Na fila</Badge>;
  if (anchor.status === 'SUBMITTED') return <Badge tone="info">Enviado</Badge>;
  if (anchor.status === 'FAILED') return <Badge tone="warn">Falhou</Badge>;
  if (mode === 'simulated') return <Badge tone="tag">Confirmado em simulação</Badge>;
  if (mode === 'real') {
    return anchor.network === 'CURRENT_FABRIC'
      ? <Badge tone="ok">Comprovado</Badge>
      : <Badge tone="tag">Confirmado em outra rede</Badge>;
  }
  return <Badge>Confirmado na rede</Badge>;
}

export function ProofsPage() {
  const summary = useQuery({ queryKey: ['anchors', 'summary'], queryFn: () => get<Summary>('/anchors') });
  const mode = summary.data?.network.mode;
  return (
    <>
      <PageHead title="Provas">
        Cada registro ganha uma impressão digital, enviada a um livro compartilhado para que ninguém o altere sem ser notado.
      </PageHead>
      <div className="stack">
        {mode === 'simulated' && (
          <Notice tone="warn">Esta instalação usa uma rede simulada. As confirmações ainda não têm valor legal.</Notice>
        )}
        <Lookup mode={mode} />
        <Card title="Envios da organização" flush>
          <Loaded query={summary}>{(result) => <Totals summary={result} />}</Loaded>
        </Card>
        <AnimalCoverage mode={mode} />
        <Recent mode={mode} />
      </div>
    </>
  );
}

function Totals({ summary }: { summary: Summary }) {
  const count = (status: Anchor['status']) => summary.data.find((item) => item.status === status)?.count ?? 0;
  const { mode, confirmed } = summary.network;
  if (summary.data.length === 0) {
    return <Empty title="Nenhum envio ainda">Quando houver registros, a impressão digital de cada um aparece aqui.</Empty>;
  }
  return (
    <div className="stats">
      {mode === 'real' ? (
        <>
          <Stat label="Comprovados" value={confirmed} />
          <Stat label="Em outra rede" value={Math.max(0, count('CONFIRMED') - confirmed)} />
        </>
      ) : <Stat label="Confirmados em simulação" value={count('CONFIRMED')} />}
      <Stat label="Enviados" value={count('SUBMITTED')} />
      <Stat label="Na fila" value={count('PENDING')} />
      <Stat label="Com falha" value={count('FAILED')} />
    </div>
  );
}

function Stat({ label: title, value }: { label: string; value: number }) {
  return (
    <div className="stat">
      <span>{title}</span>
      <strong>{number(value)}</strong>
    </div>
  );
}

function Lookup({ mode }: { mode: Mode }) {
  const [params, setParams] = useSearchParams();
  const id = params.get('registro')?.trim() ?? '';
  return (
    <Card title="Conferir um registro" flush>
      <LookupForm
        key={id}
        initial={id}
        onSearch={(value) => setParams(value ? { registro: value } : {})}
      />
      {id && (UUID.test(id)
        ? <Proof id={id} mode={mode} />
        : <Empty title="Código incompleto ou errado">Cole o código do registro inteiro, com os traços.</Empty>)}
    </Card>
  );
}

function LookupForm({ initial, onSearch }: { initial: string; onSearch: (value: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <form className="filters" onSubmit={(event) => { event.preventDefault(); onSearch(value.trim()); }}>
      <Field label="Código do registro" className="grow">
        <input className="mono" value={value} onChange={(event) => setValue(event.target.value)} />
      </Field>
      <Button type="submit" variant="primary" icon={Search}>Conferir registro</Button>
    </form>
  );
}

function Proof({ id, mode }: { id: string; mode: Mode }) {
  const query = useQuery({ queryKey: ['anchors', 'proof', id], queryFn: () => get<Anchor>(`/anchors/${id}/proof`) });
  if (query.error instanceof ApiError && query.error.status === 404) {
    return <Empty title="Registro não encontrado">Confira o código. Registro recusado ou ainda não enviado pelo celular não tem prova.</Empty>;
  }
  return (
    <Loaded query={query}>
      {(anchor) => (
        <div className="card-body break" style={{ display: 'grid', gap: 12 }}>
          <div><Situation anchor={anchor} mode={mode} /></div>
          <Line title="Impressão digital"><Code value={anchor.payloadHash} short={false} /></Line>
          <Line title="TxID"><Code value={anchor.txId} short={false} /></Line>
          <Line title="Bloco"><span className="mono">{anchor.blockNumber ?? NONE}</span></Line>
          <Line title="Organizações que endossaram">{anchor.endorsingOrgs?.length ? anchor.endorsingOrgs.join(', ') : NONE}</Line>
          <Line title="Confirmado em">{dateTime(anchor.confirmedAt)}</Line>
          {anchor.status === 'FAILED' && (
            <Notice tone="warn">
              O envio falhou. Tentativas: {number(anchor.attempt)}.
              {anchor.lastError && <div className="mono small">{anchor.lastError}</div>}
            </Notice>
          )}
        </div>
      )}
    </Loaded>
  );
}

function Line({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="soft small">{title}</div>
      <div>{children}</div>
    </div>
  );
}

function AnimalCoverage({ mode }: { mode: Mode }) {
  const query = useQuery({ queryKey: ['anchors', 'animals'], queryFn: () => get<Coverage>('/anchors/animals') });
  // A API só conta endossos das organizações atuais: na rede simulada o total não é confiável.
  const real = mode === 'real';
  const status = (value: Coverage['data'][number]['registrationStatus']) => {
    if (value === 'NO_REGISTER_EVENT') return <Badge>Sem registro de cadastro</Badge>;
    if (value === 'OTHER_OR_SIMULATED') return <Badge tone="warn">Cadastro sem confirmação na rede atual</Badge>;
    return <Badge tone="ok">Cadastro comprovado</Badge>;
  };
  return (
    <Card title="Situação por animal" flush>
      <Loaded query={query}>
        {({ data, summary }) => data.length === 0
          ? <Empty title="Nenhum animal nesta propriedade">Cadastre os animais para acompanhar as provas.</Empty>
          : (
            <>
              {(real || mode === 'simulated') && (
                <div className="card-body">
                  <p>
                    {real
                      ? `${number(summary.registeredOnCurrentFabric)} de ${number(summary.animals)} animais com cadastro comprovado. ${number(summary.withCurrentFabricEvent)} com pelo menos um registro comprovado.`
                      : 'A contagem de provas por animal só aparece com a rede definitiva.'}
                  </p>
                </div>
              )}
              <DataTable
                rows={data}
                rowKey={(row) => row.animalId}
                noun={['animal', 'animais']}
                columns={[
                  {
                    id: 'animal',
                    label: 'Animal',
                    sort: (row) => row.visualTagNumber,
                    render: (row) => (
                      <Link to={`/rebanho/${row.animalId}`} aria-label={`Abrir ficha do animal ${row.visualTagNumber ?? 'sem brinco'}`}>
                        <EarTag number={row.visualTagNumber} size={34} />
                      </Link>
                    ),
                  },
                  ...(real ? [
                    { id: 'status', label: 'Cadastro', render: (row: Coverage['data'][number]) => status(row.registrationStatus) },
                    { id: 'confirmed', label: 'Comprovados', numeric: true, sort: (row: Coverage['data'][number]) => row.currentFabricEventCount, render: (row: Coverage['data'][number]) => number(row.currentFabricEventCount) },
                  ] : []),
                  { id: 'total', label: 'Registros', numeric: true, sort: (row) => row.eventCount, render: (row) => number(row.eventCount) },
                  { id: 'last', label: 'Último registro', sort: (row) => row.lastEventAt, render: (row) => row.lastEventAt ? `${label(EVENTS, row.lastEventType)}, ${dateTime(row.lastEventAt)}` : NONE },
                ]}
              />
            </>
          )}
      </Loaded>
    </Card>
  );
}

function Recent({ mode }: { mode: Mode }) {
  const query = useQuery({
    queryKey: ['anchors', 'recent'],
    queryFn: async () => (await get<{ data: Anchor[] }>('/anchors/recent?limit=50')).data,
  });
  return (
    <Card title="Últimos envios" flush>
      <Loaded query={query}>
        {(rows) => rows.length === 0
          ? <Empty title="Nenhum envio ainda">Os registros do campo aparecem aqui depois de chegarem ao servidor.</Empty>
          : (
            <DataTable
              rows={rows}
              rowKey={(row) => `${row.subjectId}-${row.createdAt}`}
              noun={['envio', 'envios']}
              columns={[
                { id: 'when', label: 'Quando', sort: (row) => row.createdAt, render: (row) => dateTime(row.createdAt) },
                { id: 'hash', label: 'Impressão digital', render: (row) => <Code value={row.payloadHash} /> },
                { id: 'tx', label: 'TxID', render: (row) => <Code value={row.txId} /> },
                { id: 'block', label: 'Bloco', numeric: true, render: (row) => <span className="mono">{row.blockNumber ?? NONE}</span> },
                { id: 'status', label: 'Situação', render: (row) => <Situation anchor={row} mode={mode} /> },
                { id: 'open', label: '', render: (row) => <Link to={`?registro=${row.subjectId}`} onClick={() => window.scrollTo(0, 0)}>Conferir</Link> },
              ]}
            />
          )}
      </Loaded>
    </Card>
  );
}
