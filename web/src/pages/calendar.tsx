import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Syringe } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dueState, inPeriod, words, type DueState } from '../lib/find';
import { date, NONE, plural } from '../lib/format';
import { usePageSearch } from '../lib/page-search';
import { useList, useProducts, useProperties } from '../lib/queries';
import { Badge, Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { Elsewhere } from '../ui/elsewhere';
import { PickerField } from '../ui/picker';
import { DataTable } from '../ui/table';
import { RecordDialog } from './health';

type Rule = {
  id: string;
  name: string;
  productCode: string;
  productName: string;
  productActive: boolean;
  sex: 'M' | 'F' | null;
  minAgeMonths: number | null;
  maxAgeMonths: number | null;
  repeatDays: number | null;
  propertyId: string | null;
  propertyName: string | null;
  active: boolean;
};

type Due = {
  animalId: string;
  visualTagNumber: string | null;
  status: 'LATE' | 'SOON' | 'OK' | 'UNKNOWN';
  dueOn: string | null;
  lastOn: string | null;
};

type ScheduledRule = Rule & { animals: Due[] };

const WRITERS = ['VETE', 'PROD', 'TECN'];

const STATES: Record<DueState, string> = {
  atrasado: 'Atrasado',
  janela: 'Vence em 30 dias',
  porvir: 'Por vir',
  emdia: 'Em dia, sem próxima dose',
  semdata: 'Sem data de nascimento',
};

function describeRule(rule: Rule): string {
  const who = rule.sex === 'F' ? 'Fêmeas' : rule.sex === 'M' ? 'Machos' : 'Machos e fêmeas';
  const { minAgeMonths: min, maxAgeMonths: max } = rule;
  const age = min !== null && max !== null ? ` de ${min} a ${max} meses`
    : min !== null ? ` a partir de ${plural(min, 'mês', 'meses')}`
    : max !== null ? ` até ${plural(max, 'mês', 'meses')}`
    : ' de qualquer idade';
  const often = rule.repeatDays === null ? 'uma vez na vida' : `repete a cada ${plural(rule.repeatDays, 'dia', 'dias')}`;
  return `${rule.productName}. ${who}${age}, ${often}.${rule.propertyName ? ` Só em ${rule.propertyName}.` : ''}`;
}

export function CalendarPage() {
  const { allows, can, hasRole, sees } = useAuth();
  const writes = hasRole(...WRITERS) && allows('HEALTH');
  const calendar = useList<ScheduledRule[]>(['health-calendar'], '/health/calendar');
  const rules = useList<Rule[]>(['health-protocols'], '/health/protocols');
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const [applying, setApplying] = useState<{ productRef: string; animalIds: string[] } | null>(null);
  const off = rules.data?.filter((rule) => !rule.active) ?? [];
  return (
    <>
      <PageHead
        title="Calendário sanitário"
        actions={writes && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Criar regra</Button>}
      >
        Quem está atrasado e o que vence nos próximos 30 dias, pelas regras da fazenda.
      </PageHead>
      <div className="stack">
        {can('reports.export') && sees('REPORTS') && (
          <Notice>
            Brucelose: comprove no órgão do estado até 10 de julho e até 10 de janeiro.{' '}
            <Link to="/relatorios?relatorio=brucellosis">Abrir o comprovante</Link>
          </Notice>
        )}
        <Loaded query={calendar}>
          {(data) => data.length === 0
            ? (
              <Card>
                <Empty title="Nenhuma regra ligada nesta fazenda">
                  {writes
                    ? 'Toque em Criar regra e diga o produto, em quais animais e de quanto em quanto tempo. Exemplo para conversar com o veterinário: brucelose costuma ser em fêmeas de 3 a 8 meses, dose única, aplicada por veterinário cadastrado. Confirme com ele essa regra e as campanhas do seu estado.'
                    : 'Peça ao veterinário ou ao responsável pela fazenda para criar as regras.'}
                </Empty>
              </Card>
            )
            : (
              <Schedule
                rules={data}
                onEdit={writes ? setEditing : undefined}
                onApply={(productRef, animalIds) => setApplying({ productRef, animalIds })}
              />
            )}
        </Loaded>
        {off.length > 0 && (
          <Card title="Regras desligadas" flush>
            <DataTable
              rows={off}
              rowKey={(rule) => rule.id}
              noun={['regra', 'regras']}
              columns={[
                {
                  id: 'name',
                  label: 'Regra',
                  render: (rule) => (<><strong>{rule.name}</strong><div className="soft small">{describeRule(rule)}</div></>),
                },
                { id: 'edit', label: 'Ações', render: (rule) => writes && <Button small onClick={() => setEditing(rule)}>Mudar regra</Button> },
              ]}
            />
          </Card>
        )}
      </div>
      {editing && <RuleDialog rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {applying && <RecordDialog kind="VACCINATION" {...applying} onClose={() => setApplying(null)} />}
    </>
  );
}

type Entry = { rule: ScheduledRule; animal: Due | null };

/** A busca e os filtros valem para todas as regras juntas: regra sem ninguém achado some da tela. */
function Schedule({ rules, onEdit, onApply }: {
  rules: ScheduledRule[];
  onEdit?: (rule: Rule) => void;
  onApply: (productRef: string, animalIds: string[]) => void;
}) {
  const [params, setParams] = useSearchParams();
  const state = params.get('situacao') ?? '';
  const ruleId = params.get('regra') ?? '';
  const from = params.get('de') ?? '';
  const to = params.get('ate') ?? '';
  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });
  const entries = useMemo(() => rules.flatMap((rule): Entry[] => rule.animals.length === 0
    ? [{ rule, animal: null }]
    : rule.animals.map((animal) => ({ rule, animal }))), [rules]);
  const chosen = useMemo(() => entries.filter(({ rule, animal }) =>
    (!ruleId || rule.id === ruleId) &&
    (!state || (!!animal && dueState(animal) === state)) &&
    (!(from || to) || (!!animal && inPeriod(animal.dueOn, from, to)))), [entries, ruleId, state, from, to]);
  const text = useCallback(({ rule, animal }: Entry) => words(
    rule.name, rule.productName, animal && (animal.visualTagNumber ?? 'sem número'), animal && STATES[dueState(animal)],
  ), []);
  const { rows: found, query, clear, elsewhere } = usePageSearch(chosen, text);
  const filtered = !!(state || ruleId || from || to);
  const narrowed = !!(state || from || to || query);
  const shown = rules.filter((rule) => found.some((entry) => entry.rule === rule));
  const clearAll = () => {
    clear();
    setParams({}, { replace: true });
  };
  return (
    <>
      <Card flush>
        <div className="filters">
          <PickerField
            label="Situação" value={state} onChange={(value) => setParam('situacao', value)}
            options={[{ value: '', label: 'Atrasados e vencendo' }, ...Object.entries(STATES).map(([id, name]) => ({ value: id, label: name }))]}
          />
          <PickerField
            label="Regra" value={ruleId} onChange={(value) => setParam('regra', value)}
            options={[{ value: '', label: 'Todas as regras' }, ...rules.map((rule) => ({ value: rule.id, label: rule.name }))]}
          />
          <Field label="Vence de">
            <input type="date" value={from} max={to || undefined} onChange={(event) => setParam('de', event.target.value)} />
          </Field>
          <Field label="Vence até">
            <input type="date" value={to} min={from || undefined} onChange={(event) => setParam('ate', event.target.value)} />
          </Field>
          {filtered && <Button variant="quiet" onClick={clearAll}>Limpar filtros</Button>}
        </div>
      </Card>
      {shown.length === 0 && query && elsewhere && <Card><Elsewhere /></Card>}
      {shown.length === 0 && !(query && elsewhere) && (
        <Card>
          <Empty
            title={query ? `Nada com “${query}” no calendário` : 'Nada com esses filtros'}
            action={<Button onClick={clearAll}>{query ? 'Limpar busca e filtros' : 'Limpar filtros'}</Button>}
          />
        </Card>
      )}
      {shown.map((rule) => {
        const mine = found.flatMap((entry) => entry.rule === rule && entry.animal ? [entry.animal] : []);
        return (
          <RuleCard
            key={rule.id}
            rule={rule}
            found={mine}
            narrowed={narrowed}
            onEdit={onEdit && (() => onEdit(rule))}
            onApply={(animalIds) => onApply(rule.productCode, animalIds)}
          />
        );
      })}
    </>
  );
}

function RuleCard({ rule, found, narrowed, onEdit, onApply }: {
  rule: ScheduledRule;
  /** Os animais que a busca e os filtros deixaram. */
  found: Due[];
  /** Procurando alguém: aparece também quem está em dia. */
  narrowed: boolean;
  onEdit?: () => void;
  onApply: (animalIds: string[]) => void;
}) {
  const { canRecord } = useAuth();
  const of = (status: Due['status']) => rule.animals.filter((animal) => animal.status === status);
  const late = of('LATE');
  const soon = of('SOON');
  const unknown = of('UNKNOWN');
  const ok = of('OK').length;
  const listed = narrowed ? found : found.filter((animal) => animal.status === 'LATE' || animal.status === 'SOON');
  // O botão só alcança quem está na tela: quem procurou três não pode vacinar cinquenta.
  const applying = listed.filter((animal) => animal.status === 'LATE');
  return (
    <Card title={rule.name} action={onEdit && <Button small onClick={onEdit}>Mudar regra</Button>}>
      <div className="stack">
        <p className="soft">{describeRule(rule)}</p>
        {rule.animals.length === 0
          ? <p>Nenhum animal desta fazenda se encaixa nesta regra agora.</p>
          : (
            <div className="row">
              {late.length > 0 && <Badge tone="warn">{plural(late.length, 'atrasado', 'atrasados')}</Badge>}
              {soon.length > 0 && <Badge tone="tag">{plural(soon.length, 'vence', 'vencem')} em 30 dias</Badge>}
              {ok > 0 && <Badge tone="ok">{ok} em dia</Badge>}
              {unknown.length > 0 && <Badge>{unknown.length} sem data de nascimento</Badge>}
            </div>
          )}
        {applying.length > 0 && !rule.productActive && (
          <Notice tone="warn">O produto desta regra está desligado. Ligue em <Link to="/sanidade">Vacinas e remédios</Link> para registrar.</Notice>
        )}
        {applying.length > 0 && rule.productActive && canRecord('VACCINATION') && (
          <div>
            <Button variant="primary" icon={Syringe} onClick={() => onApply(applying.map((animal) => animal.animalId))}>
              Registrar vacina nos {applying.length === 1 ? 'atrasados (1)' : `${applying.length} atrasados`}
            </Button>
          </div>
        )}
        {applying.length > 0 && rule.productActive && !canRecord('VACCINATION') && (
          <p className="soft">Quem registra vacina pelo site é o produtor, o técnico ou o veterinário. O operador registra pelo celular.</p>
        )}
        {listed.length > 0 && (
          <DataTable
            rows={listed}
            rowKey={(animal) => animal.animalId}
            searchable={false}
            // Várias regras na mesma tela: cada cartão mostra pouco de cada vez.
            pageSize={10}
            noun={['animal', 'animais']}
            columns={[
              {
                id: 'tag',
                label: 'Brinco',
                sort: (animal) => animal.visualTagNumber,
                render: (animal) => (
                  <Link to={`/rebanho/${animal.animalId}`} aria-label={`Abrir ficha do brinco ${animal.visualTagNumber ?? 'sem número'}`}>
                    <EarTag number={animal.visualTagNumber} size={34} />
                  </Link>
                ),
              },
              {
                id: 'due',
                label: 'Quando',
                sort: (animal) => animal.dueOn,
                render: (animal) => {
                  const state = dueState(animal);
                  if (state === 'atrasado') return <Badge tone="warn">{animal.lastOn ? `Venceu ${date(animal.dueOn)}` : 'Nunca tomou'}</Badge>;
                  if (state === 'janela') return <Badge tone="tag">Vence {date(animal.dueOn)}</Badge>;
                  if (state === 'porvir') return <Badge tone="info">Vence {date(animal.dueOn)}</Badge>;
                  return <Badge tone={state === 'emdia' ? 'ok' : 'plain'}>{STATES[state]}</Badge>;
                },
              },
              { id: 'last', label: 'Última dose', render: (animal) => animal.lastOn ? date(animal.lastOn) : NONE },
            ]}
          />
        )}
        {!narrowed && unknown.length > 0 && (
          <details>
            <summary>Ver os {unknown.length} sem data de nascimento</summary>
            <p className="soft small">Sem a data de nascimento não dá para saber se é a vez deles.</p>
            <div className="row">
              {unknown.map((animal) => (
                <Link key={animal.animalId} to={`/rebanho/${animal.animalId}`} aria-label={`Abrir ficha do brinco ${animal.visualTagNumber ?? 'sem número'}`}>
                  <EarTag number={animal.visualTagNumber} size={34} />
                </Link>
              ))}
            </div>
          </details>
        )}
      </div>
    </Card>
  );
}

/** Campo numérico vazio vira `null`: sem limite. */
const optional = (value: string) => value.trim() === '' ? null : Number(value);

function RuleDialog({ rule, onClose }: { rule: Rule | null; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const products = useProducts(true);
  const properties = useProperties();
  const [name, setName] = useState(rule?.name ?? '');
  const [productCode, setProductCode] = useState(rule?.productCode ?? '');
  const [sex, setSex] = useState<'ALL' | 'F' | 'M'>(rule?.sex ?? 'ALL');
  const [min, setMin] = useState(String(rule?.minAgeMonths ?? ''));
  const [max, setMax] = useState(String(rule?.maxAgeMonths ?? ''));
  const [dose, setDose] = useState<'ONCE' | 'REPEAT' | ''>(rule ? rule.repeatDays === null ? 'ONCE' : 'REPEAT' : '');
  const [days, setDays] = useState(String(rule?.repeatDays ?? ''));
  const [propertyId, setPropertyId] = useState(rule?.propertyId ?? '');
  const [problem, setProblem] = useState('');
  const save = useMutation({
    mutationFn: (active: boolean) => {
      const body = {
        name: name.trim(),
        productCode,
        sex: sex === 'ALL' ? null : sex,
        minAgeMonths: optional(min),
        maxAgeMonths: optional(max),
        repeatDays: dose === 'REPEAT' ? Number(days) : null,
        propertyId: propertyId || null,
      };
      return rule
        ? send('PATCH', `/health/protocols/${rule.id}`, { ...body, active })
        : send('POST', '/health/protocols', body);
    },
    onSuccess: (_, active) => {
      void client.invalidateQueries({ queryKey: ['health-calendar'] });
      void client.invalidateQueries({ queryKey: ['health-protocols'] });
      toast(!rule ? 'Regra criada' : active === rule.active ? 'Regra salva' : active ? 'Regra ligada' : 'Regra desligada');
      onClose();
    },
  });
  const submit = (active: boolean) => {
    if (save.isPending) return;
    const missing = name.trim().length < 2 ? 'Dê um nome para a regra.'
      : !productCode ? 'Escolha o produto.'
      : !dose ? 'Diga se é uma vez na vida ou se repete.'
      : dose === 'REPEAT' && !(Number(days) >= 1) ? 'Diga de quantos em quantos dias repete.'
      : '';
    setProblem(missing);
    if (!missing) save.mutate(active);
  };
  const choices = products.data?.filter((product) => product.active || product.code === rule?.productCode) ?? [];
  return (
    <Dialog
      title={rule ? 'Mudar regra' : 'Criar regra'}
      onClose={onClose}
      onSubmit={() => submit(rule?.active ?? true)}
      footer={(
        <>
          {rule && <Button onClick={() => submit(!rule.active)} disabled={save.isPending}>{rule.active ? 'Desligar regra' : 'Ligar regra'}</Button>}
          <Button type="submit" variant="primary" busy={save.isPending}>{rule ? 'Salvar regra' : 'Criar regra'}</Button>
        </>
      )}
    >
      <div className="form">
        {save.error ? <Notice tone="warn">{messageOf(save.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <Field label="Nome da regra">
          <input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Produto" hint="Não achou? Cadastre em Vacinas e remédios.">
          <select required value={productCode} onChange={(event) => setProductCode(event.target.value)}>
            <option value="">Escolha o produto</option>
            {choices.map((product) => <option key={product.code} value={product.code}>{product.name}</option>)}
          </select>
        </Field>
        <Choice
          label="Em quais animais"
          value={sex}
          options={[{ value: 'ALL', label: 'Todos' }, { value: 'F', label: 'Fêmeas' }, { value: 'M', label: 'Machos' }]}
          onChange={setSex}
        />
        <div className="form-row">
          <Field label="Idade mínima, em meses" hint="Pode ficar vazio">
            <input type="number" inputMode="numeric" min={0} max={360} step={1} value={min} onChange={(event) => setMin(event.target.value)} />
          </Field>
          <Field label="Idade máxima, em meses" hint={choices.find((product) => product.code === productCode)?.target === 'BRUCELLOSIS'
            ? 'Na brucelose, sai da lista ao completar essa idade' : 'Quem passar sai da lista'}>
            <input type="number" inputMode="numeric" min={0} max={360} step={1} value={max} onChange={(event) => setMax(event.target.value)} />
          </Field>
        </div>
        <Choice
          label="Quantas vezes"
          value={dose}
          options={[{ value: 'ONCE', label: 'Uma vez na vida' }, { value: 'REPEAT', label: 'Repete' }]}
          onChange={setDose}
        />
        {dose === 'REPEAT' && (
          <Field label="Repete a cada quantos dias">
            <input type="number" inputMode="numeric" required min={1} max={3650} step={1} value={days} onChange={(event) => setDays(event.target.value)} />
          </Field>
        )}
        <PickerField
          label="Fazenda" value={propertyId} onChange={(value) => setPropertyId(value)}
          options={[{ value: '', label: 'Todas as fazendas' }, ...(properties.data?.map((property) => ({ value: property.id, label: property.name })) ?? [])]}
        />
      </div>
    </Dialog>
  );
}
