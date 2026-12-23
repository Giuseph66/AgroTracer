import './lots.css';

import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Boxes, Download, FileText, Plus, ShieldCheck } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { ApiError, saveBlob } from '../lib/api';
import { average, inHerd, inWithdrawal, onFarm, phase, phaseOf, PHASES, StatusBadges, statusWords } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { words } from '../lib/find';
import { usePageSearch, useSearchBox } from '../lib/page-search';
import { age, kg, NONE, number, plural, today } from '../lib/format';
import { useAnimals, usePaddocks } from '../lib/queries';
import { useRecord } from '../lib/record';
import { saleForecast, saleText } from '../lib/sale';
import { useSettings } from '../lib/settings';
import type { Animal, Paddock } from '../lib/types';
import { AnimalPicker } from '../ui/animal-picker';
import { Badge, Button, Card, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';

/** A API grava "Sem lote" quando a troca chega sem destino: não é um lote. */
const NO_LOT = 'Sem lote';
const lotOf = (animal: Animal) => {
  const name = animal.herdLot?.trim();
  return name && name !== NO_LOT ? name : null;
};
const same = (a: string, b: string) => a.toLocaleLowerCase('pt-BR') === b.toLocaleLowerCase('pt-BR');
const hasAlert = (animal: Animal) => !!animal.quarantined || inWithdrawal(animal);

type Lot = {
  name: string;
  animals: Animal[];
  females: number;
  males: number;
  phase: string | null;
  weight: number | null;
  gain: number | null;
  paddocks: string;
  alerts: number;
};

type Action = { kind: 'create' } | { kind: 'bring' | 'rename'; lot: string };

function lotsOf(herd: Animal[], paddocks: Paddock[] | undefined): Lot[] {
  const groups = new Map<string, Animal[]>();
  for (const animal of herd) {
    const name = lotOf(animal);
    if (!name) continue;
    const group = groups.get(name);
    if (group) group.push(animal);
    else groups.set(name, [animal]);
  }
  const names = new Map(paddocks?.map((paddock) => [paddock.id, paddock.name]));
  return [...groups].map(([name, animals]) => {
    // Fase predominante só entre quem tem data de nascimento; empate mostra as duas.
    const counts = PHASES.map((stage) => ({ stage, total: animals.filter((a) => phaseOf(a)?.id === stage.id).length }));
    const most = Math.max(...counts.map((item) => item.total));
    const places = new Set(animals.map((a) => a.paddockId
      ? names.get(a.paddockId) ?? (paddocks ? 'Outro pasto' : NONE)
      : 'Sem pasto'));
    return {
      name,
      animals,
      females: animals.filter((a) => a.sex === 'F').length,
      males: animals.filter((a) => a.sex === 'M').length,
      phase: most ? counts.filter((item) => item.total === most).map((item) => item.stage.group).join(' / ') : null,
      weight: average(animals.map((a) => a.lastWeightKg)),
      gain: average(animals.map((a) => a.gmdKgDay)),
      paddocks: [...places].sort((a, b) => a.localeCompare(b, 'pt-BR')).join(', '),
      alerts: animals.filter(hasAlert).length,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
}

function exportSheet(lots: Lot[], target: number | null) {
  const decimal = (value: number | null, digits: number) => value === null ? '' : value.toFixed(digits).replace('.', ',');
  const cell = (value: string) => {
    // Nome começado por = + - @ viraria fórmula na planilha.
    const safe = /^[=+\-@]/.test(value) && !/^-?\d+(,\d+)?$/.test(value) ? `'${value}` : value;
    return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [
    ['Lote', 'Animais', 'Fêmeas', 'Machos', 'Fase predominante', 'Peso médio (kg)', 'Ganho por dia (kg)', 'Pastos', 'Alertas',
      ...(target === null ? [] : [`Quando chega em ${target} kg (estimativa)`])],
    ...lots.map((lot) => [
      lot.name,
      String(lot.animals.length),
      String(lot.females),
      String(lot.males),
      lot.phase ?? 'Não informada',
      decimal(lot.weight, 1),
      decimal(lot.gain, 2),
      lot.paddocks,
      String(lot.alerts),
      ...(target === null ? [] : [saleText(saleForecast(lot.animals, target, today())).main]),
    ]),
  ];
  const content = lines.map((line) => line.map(cell).join(';')).join('\r\n');
  saveBlob(new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' }), `lotes-${today()}.csv`);
}

export function LotsPage() {
  const { user } = useAuth();
  return <Content key={user.propertyId} />;
}

function Content() {
  const { user, can, canRecord, sees } = useAuth();
  const animals = useAnimals();
  const paddocks = usePaddocks().data;
  const settings = useSettings().data;
  const target = settings?.values['herd.targetWeightKg'] ?? null;
  const [params, setParams] = useSearchParams();
  const [action, setAction] = useState<Action | null>(null);
  const openName = params.get('lote');
  const { setQuery } = useSearchBox();
  const open = (name: string | null) => {
    // A busca era da lista de lotes: dentro do lote ela esconderia os animais.
    setQuery('');
    setParams(name ? { lote: name } : {});
  };

  const herd = useMemo(() => animals.data?.filter(inHerd) ?? [], [animals.data]);
  const lots = useMemo(() => lotsOf(herd, paddocks), [herd, paddocks]);
  const lotText = useCallback((lot: Lot) => words(lot.name, lot.paddocks, lot.phase, lot.alerts > 0 && 'alerta'), []);
  // Dentro de um lote a busca é da tabela de animais, não desta.
  const { rows, query, clear } = usePageSearch(lots, lotText, openName === null);
  const opened = openName === null ? undefined : lots.find((lot) => lot.name === openName);
  const canMove = canRecord('LOT_CHANGE') && !!animals.data;

  const create = canMove && <Button variant="primary" icon={Plus} onClick={() => setAction({ kind: 'create' })}>Montar lote</Button>;
  const lotButtons = (name: string, small?: boolean) => canMove && (
    <>
      <Button small={small} onClick={() => setAction({ kind: 'bring', lot: name })}>Trazer animais</Button>
      <Button small={small} onClick={() => setAction({ kind: 'rename', lot: name })}>Mudar nome do lote</Button>
    </>
  );

  const columns: Column<Lot>[] = [
    {
      id: 'name',
      label: 'Lote',
      sort: (lot) => lot.name,
      render: (lot) => <button type="button" className="lot-name" onClick={() => open(lot.name)}>{lot.name}</button>,
    },
    {
      id: 'animals',
      label: 'Animais',
      numeric: true,
      sort: (lot) => lot.animals.length,
      render: (lot) => (
        <>
          {number(lot.animals.length)}
          <div className="soft small">{plural(lot.females, 'fêmea', 'fêmeas')}, {plural(lot.males, 'macho', 'machos')}</div>
        </>
      ),
    },
    { id: 'phase', label: 'Fase predominante', render: (lot) => lot.phase ?? <span className="soft">Não informada</span> },
    { id: 'weight', label: 'Peso médio', numeric: true, sort: (lot) => lot.weight, render: (lot) => kg(lot.weight) },
    { id: 'gain', label: 'Ganho por dia', numeric: true, sort: (lot) => lot.gain, render: (lot) => kg(lot.gain, 2) },
    ...(target === null ? [] : [{
      id: 'sale',
      label: `Chega em ${number(target)} kg`,
      sort: (lot: Lot) => saleForecast(lot.animals, target, today()).date,
      render: (lot: Lot) => {
        const forecast = saleForecast(lot.animals, target, today());
        return <>{saleText(forecast).main}<div className="soft small">{forecast.measured} de {forecast.total} com ganho</div></>;
      },
    }]),
    { id: 'paddocks', label: 'Pastos', render: (lot) => <div className="lot-paddocks">{lot.paddocks}</div> },
    {
      id: 'alerts',
      label: 'Alertas',
      sort: (lot) => lot.alerts,
      render: (lot) => lot.alerts > 0
        ? <Badge tone="warn">{plural(lot.alerts, 'alerta', 'alertas')}</Badge>
        : <span className="soft">Nenhum</span>,
    },
    { id: 'actions', label: '', render: (lot) => <div className="lot-actions">{lotButtons(lot.name, true)}</div> },
  ];

  const inLots = herd.filter((animal) => lotOf(animal));
  const dialog = action && animals.data && (
    <LotDialog
      action={action}
      animals={animals.data}
      lotNames={lots.map((lot) => lot.name)}
      onClose={() => setAction(null)}
      onRenamed={(from, to) => { if (openName === from) open(to); }}
    />
  );

  if (openName !== null) {
    return (
      <>
        <PageHead title={`Lote ${openName}`} actions={opened && (
          <>
            {sees('REPORTS') && <Link className="btn" to={`/provas?lote=${encodeURIComponent(opened.name)}`}><ShieldCheck size={18} aria-hidden />Ver as provas</Link>}
            {can('reports.export') && sees('REPORTS') && <Link className="btn" to={`/relatorios?relatorio=packer&lote=${encodeURIComponent(opened.name)}`}><FileText size={18} aria-hidden />Folha para o frigorífico</Link>}
            {lotButtons(opened.name)}
          </>
        )}>
          <Link to="/lotes" className="row" style={{ gap: 6 }}><ArrowLeft size={16} aria-hidden />Todos os lotes</Link>
        </PageHead>
        {opened && settings && <div className="lot-sale-block"><SaleCard animals={opened.animals} target={target} /></div>}
        <Card flush>
          <Loaded query={animals}>
            {() => opened
              ? <LotAnimals animals={opened.animals} paddocks={paddocks} />
              // Depois de mudar o nome a lista ainda está chegando: não é lote vazio.
              : animals.isFetching
                ? <div className="skeleton" role="status" aria-label="Carregando"><i /><i /></div>
                : <Empty title="Este lote não tem animais" action={<Button onClick={() => open(null)}>Ver todos os lotes</Button>} />}
          </Loaded>
        </Card>
        {dialog}
      </>
    );
  }

  return (
    <>
      <PageHead
        title="Lotes"
        actions={(
          <>
            {can('reports.export') && !user.support && <Button icon={Download} disabled={rows.length === 0} onClick={() => exportSheet(rows, target)}>Baixar planilha</Button>}
            {create}
          </>
        )}
      >
        Os grupos de manejo do rebanho e como cada um está.
      </PageHead>
      <Loaded query={animals}>
        {() => (
          <div className="stack">
            <Card flush>
              <div className="stats">
                <div className="stat"><span>Lotes</span><strong>{number(lots.length)}</strong></div>
                <div className="stat"><span>Animais em lote</span><strong>{number(inLots.length)}</strong></div>
                <div className="stat"><span>Animais sem lote</span><strong>{number(herd.length - inLots.length)}</strong></div>
                <div className="stat">
                  <span>Em quarentena ou carência</span>
                  <strong>{number(inLots.filter(hasAlert).length)}</strong>
                  <small className="soft">dentro de lotes</small>
                </div>
              </div>
            </Card>
            <Card flush>
              {lots.length === 0 ? (
                <Empty title="Nenhum lote montado" action={create && <Button icon={Boxes} onClick={() => setAction({ kind: 'create' })}>Montar lote</Button>}>
                  {canMove ? 'Dê um nome ao grupo e escolha os animais.' : 'Os lotes aparecem quando quem cuida do campo colocar animais neles.'}
                </Empty>
              ) : (
                <>
                  {rows.length > 0
                    ? <div className="lot-table"><DataTable rows={rows} columns={columns} rowKey={(lot) => lot.name} searchable={false} onOpen={(lot) => open(lot.name)} noun={['lote', 'lotes']} /></div>
                    : <Empty title={`Nenhum lote com “${query}”`} action={<Button onClick={clear}>Limpar busca</Button>} />}
                </>
              )}
            </Card>
            {settings && target === null && lots.length > 0 && <NoTarget />}
            {target !== null && lots.length > 0 && <p className="soft small">{ESTIMATE}</p>}
          </div>
        )}
      </Loaded>
      {dialog}
    </>
  );
}

const ESTIMATE = 'A data é uma estimativa pelo ganho entre as últimas pesagens: chuva, pasto e trato mudam o ganho.';

function NoTarget() {
  return (
    <p className="soft">
      Para saber quando cada lote chega no peso, escolha o peso de venda em <Link to="/ajustes/avisos">Ajustes</Link>.
    </p>
  );
}

/** Quando o lote chega no peso de venda escolhido em Ajustes. */
function SaleCard({ animals, target }: { animals: Animal[]; target: number | null }) {
  if (target === null) return <NoTarget />;
  const { main, basis } = saleText(saleForecast(animals, target, today()));
  return (
    <Card title={`Quando chega em ${number(target)} kg`}>
      <p><strong className="lot-sale">{main}</strong></p>
      <p className="soft">{basis}</p>
      <p className="soft small">{ESTIMATE}</p>
    </Card>
  );
}

function LotAnimals({ animals, paddocks }: { animals: Animal[]; paddocks: Paddock[] | undefined }) {
  const navigate = useNavigate();
  const names = new Map(paddocks?.map((paddock) => [paddock.id, paddock.name]));
  const columns: Column<Animal>[] = [
    { id: 'tag', label: 'Brinco', sort: (a) => a.visualTagNumber, render: (a) => <EarTag number={a.visualTagNumber} size={40} /> },
    { id: 'animal', label: 'Animal', render: (a) => [a.sex === 'F' ? 'Fêmea' : 'Macho', a.birthDate && age(a.birthDate)].filter(Boolean).join(', ') },
    { id: 'phase', label: 'Fase', render: (a) => phase(a) ?? <span className="soft">Não informada</span> },
    { id: 'status', label: 'Situação', search: statusWords, render: (a) => <StatusBadges animal={a} /> },
    { id: 'paddock', label: 'Pasto', render: (a) => a.paddockId ? names.get(a.paddockId) ?? (paddocks ? 'Outro pasto' : NONE) : 'Sem pasto' },
    { id: 'weight', label: 'Peso', numeric: true, sort: (a) => a.lastWeightKg === null ? null : Number(a.lastWeightKg), render: (a) => kg(a.lastWeightKg) },
    { id: 'gmd', label: 'Ganho por dia', numeric: true, sort: (a) => a.gmdKgDay === null ? null : Number(a.gmdKgDay), render: (a) => kg(a.gmdKgDay, 2) },
  ];
  return (
    <DataTable
      rows={animals}
      columns={columns}
      rowKey={(animal) => animal.animalId}
      onOpen={(animal) => navigate(`/rebanho/${animal.animalId}`)}
      noun={['animal', 'animais']}
    />
  );
}

/**
 * Lote não tem cadastro próprio: montar, trazer e mudar o nome são uma troca de
 * lote (LOT_CHANGE) em cada animal.
 */
function LotDialog({ action, animals, lotNames, onClose, onRenamed }: {
  action: Action;
  animals: Animal[];
  lotNames: string[];
  onClose: () => void;
  onRenamed: (from: string, to: string) => void;
}) {
  const paddocks = usePaddocks().data;
  const toast = useToast();
  const record = useRecord();
  const client = useQueryClient();
  // Foto de quando a janela abriu: repetir o envio tem de mandar o mesmo conteúdo,
  // e o nome recém-criado não pode barrar a própria repetição.
  const [before] = useState(() => ({ animals, lotNames }));
  const current = action.kind === 'create' ? null : action.lot;
  const [name, setName] = useState(action.kind === 'create' ? '' : action.lot);
  const [selected, setSelected] = useState(() => new Set(action.kind === 'rename'
    ? animals.filter((a) => inHerd(a) && lotOf(a) === action.lot).map((a) => a.animalId)
    : []));
  const [refused, setRefused] = useState<{ animalId: string; message: string }[]>([]);
  const refusal = record.error instanceof ApiError && record.error.status === 422;
  const locked = !!record.error && !refusal;

  const lot = name.trim().replace(/\s+/g, ' ');
  const target = action.kind === 'bring' ? action.lot : lot;
  const reserved = action.kind !== 'bring' && same(lot, NO_LOT);
  const taken = action.kind !== 'bring' && before.lotNames.some((other) => other !== current && same(other, lot));
  const ready = selected.size > 0 && target !== '' && !reserved && !taken && !(action.kind === 'rename' && lot === current);

  const candidates = animals.filter((a) => onFarm(a) && lotOf(a) !== target);
  const leaving = action.kind === 'rename' ? 0 : before.animals.filter((a) => {
    const from = lotOf(a);
    return selected.has(a.animalId) && from !== null && from !== target;
  }).length;
  const tagOf = (animalId: string) => {
    const tag = before.animals.find((a) => a.animalId === animalId)?.visualTagNumber;
    return tag ? `Brinco ${tag}` : 'Animal sem brinco';
  };
  const title = action.kind === 'create' ? 'Montar lote'
    : action.kind === 'bring' ? `Trazer animais para ${action.lot}`
    : `Mudar nome do lote ${action.lot}`;
  const verb = action.kind === 'create' ? 'Montar lote' : action.kind === 'bring' ? 'Trazer animais' : 'Mudar nome do lote';
  const close = () => {
    if (!record.isPending) onClose();
  };

  const submit = () => {
    if (!ready || record.isPending) return;
    setRefused([]);
    record.mutate(
      [...selected].map((animalId) => {
        const animal = before.animals.find((a) => a.animalId === animalId);
        const from = animal ? lotOf(animal) : null;
        return { eventType: 'LOT_CHANGE', animalId, payload: { ...(from && { fromLot: from }), toLot: target } };
      }),
      {
        onError: () => void client.invalidateQueries(),
        onSuccess: (result) => {
          const failed = result.refused.map(({ fact, message }) => ({ animalId: fact.animalId!, message }));
          const moved = result.total - failed.length;
          if (moved > 0) toast(`${plural(moved, 'animal foi', 'animais foram')} para o lote ${target}`);
          if (action.kind === 'rename' && moved > 0 && failed.length === 0) onRenamed(action.lot, target);
          if (failed.length === 0) onClose();
          else {
            setRefused(failed);
            setSelected(new Set(failed.map((item) => item.animalId)));
          }
        },
      },
    );
  };

  return (
    <Dialog
      wide={action.kind !== 'rename'}
      title={title}
      onClose={close}
      onSubmit={submit}
      footer={(
        <>
          <Button disabled={record.isPending} onClick={close}>{refused.length > 0 ? 'Fechar' : 'Cancelar'}</Button>
          <Button type="submit" variant="primary" busy={record.isPending} disabled={!ready}>{verb}</Button>
        </>
      )}
    >
      <div className="form">
        {record.error && (
          <Notice tone="warn">
            {refusal && selected.size === 1 && `${tagOf([...selected][0]!)}: `}{messageOf(record.error)}
            {locked && ` Toque em "${verb}" para tentar de novo, ou feche para começar outra vez.`}
          </Notice>
        )}
        {refused.length > 0 && (
          <Notice tone="warn">
            <strong>{plural(refused.length, 'animal não foi movido', 'animais não foram movidos')}</strong>
            <ul className="lot-refused">
              {refused.map((item) => <li key={item.animalId}>{tagOf(item.animalId)}: {item.message}</li>)}
            </ul>
            {action.kind === 'rename' && 'Quem não foi movido continua no lote com o nome antigo.'}
          </Notice>
        )}
        {action.kind !== 'bring' && (
          <Field label={action.kind === 'create' ? 'Nome do lote' : 'Novo nome'}>
            <input value={name} maxLength={60} disabled={locked || record.isPending || refused.length > 0}
              onChange={(event) => { record.reset(); setName(event.target.value); }} />
          </Field>
        )}
        {reserved && <Notice tone="warn">"{NO_LOT}" não pode ser nome de lote. Escolha outro.</Notice>}
        {taken && <Notice tone="warn">Já existe um lote com esse nome. {action.kind === 'create' ? 'Use "Trazer animais" nele ou escolha outro nome.' : 'Para juntar os animais, use "Trazer animais" nele, ou escolha outro nome.'}</Notice>}
        {action.kind === 'rename' ? (
          <p className="soft">{plural(selected.size, 'animal vai', 'animais vão')} passar para o novo nome.</p>
        ) : candidates.length === 0 && selected.size === 0 ? (
          <Empty title="Nenhum animal para escolher">Não há outro animal na fazenda.</Empty>
        ) : (
          <fieldset className="lot-picker" disabled={locked || record.isPending}
            onKeyDown={(event) => {
              // Enter na busca não pode gravar a troca de lote.
              if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
            }}
          >
            <AnimalPicker animals={candidates} paddocks={paddocks ?? []} selected={selected}
              onChange={(next) => { record.reset(); setSelected(next); }} />
          </fieldset>
        )}
        {leaving > 0 && <Notice>{plural(leaving, 'animal escolhido vai sair do lote onde está', 'animais escolhidos vão sair do lote onde estão')}.</Notice>}
      </div>
    </Dialog>
  );
}
