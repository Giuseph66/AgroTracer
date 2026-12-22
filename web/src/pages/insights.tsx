import './insights.css';

import { Printer } from 'lucide-react';
import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { PHASES } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { date, NONE, number, plural } from '../lib/format';
import { DEATH_CAUSES, label } from '../lib/labels';
import { Bars, ChartCard, Columns, Split, Trend, type Part } from '../ui/charts';
import { Calf, Cow, Fence, Needle, Scale, Truck } from '../ui/field-icons';
import { Button, Empty, Loaded, PageHead } from '../ui/kit';
import { monthLong, monthShort, useInsights, type Insights } from './insights.data';

const PERIODS = [{ days: 90, label: '3 meses' }, { days: 180, label: '6 meses' }, { days: 365, label: '12 meses' }];

const TOPICS = [
  { id: 'rebanho', label: 'Rebanho', icon: Cow, screen: Herd, has: (data: Insights) => data.herd },
  { id: 'peso', label: 'Peso', icon: Scale, screen: Weight, has: (data: Insights) => data.weight },
  { id: 'sanidade', label: 'Sanidade', icon: Needle, screen: Health, has: (data: Insights) => data.vaccines },
  { id: 'reproducao', label: 'Reprodução', icon: Calf, screen: Breeding, has: (data: Insights) => data.reproduction },
  { id: 'pastos', label: 'Pastos', icon: Fence, screen: Pastures, has: (data: Insights) => data.paddocks || data.trough },
  { id: 'transporte', label: 'Transporte', icon: Truck, screen: Transport, has: (data: Insights) => data.trips },
] as const;

const SAGE = 'var(--sage)';
const SKY = 'var(--sky)';
const TAG = 'var(--tag-deep)';
const CLAY = 'var(--clay)';
const GRAY = 'var(--field-line)';

export function InsightsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const days = PERIODS.find((item) => String(item.days) === params.get('dias'))?.days ?? 180;
  const query = useInsights(days);
  const set = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    next.set(key, value);
    return next;
  }, { replace: true });

  return (
    <>
      <PageHead title="Indicadores" actions={(
        <>
          <div className="ins-period" data-guia="indicadores-periodo" role="group" aria-label="Período">
            {PERIODS.map((item) => (
              <button key={item.days} type="button" aria-pressed={days === item.days} onClick={() => set('dias', String(item.days))}>{item.label}</button>
            ))}
          </div>
          <Button icon={Printer} disabled={!query.data} onClick={() => window.print()}>Imprimir tudo</Button>
        </>
      )}
      >
        {query.data ? `${user.propertyName}, de ${date(query.data.from)} a ${date(query.data.today)}.` : 'Os números da fazenda em gráficos.'}
      </PageHead>
      <Loaded query={query}>
        {(data) => <Topics data={data} wanted={params.get('assunto')} loading={query.isPlaceholderData} onPick={(id) => set('assunto', id)} />}
      </Loaded>
    </>
  );
}

function Topics({ data, wanted, loading, onPick }: { data: Insights; wanted: string | null; loading: boolean; onPick: (id: string) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const topics = TOPICS.filter((topic) => topic.has(data));
  if (topics.length === 0) return <Empty title="Seu papel não mostra estes números">Peça para quem cuida dos papéis liberar a área.</Empty>;
  const current = topics.find((topic) => topic.id === wanted) ?? topics[0]!;
  const move = (event: KeyboardEvent) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = (topics.indexOf(current) + by + topics.length) % topics.length;
    onPick(topics[next]!.id);
    bar.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <>
      <div className="ins-topics" data-guia="indicadores-abas" role="tablist" aria-label="Assunto" ref={bar} onKeyDown={move}>
        {topics.map(({ id, label: name, icon: Icon }) => (
          <button key={id} id={`aba-${id}`} type="button" role="tab" aria-selected={id === current.id} aria-controls={`assunto-${id}`} tabIndex={id === current.id ? 0 : -1} onClick={() => onPick(id)}>
            <Icon size={24} aria-hidden />{name}
          </button>
        ))}
      </div>
      {/* Todos ficam prontos: a impressão leva os assuntos que não estão na tela. */}
      {topics.map(({ id, label: name, screen: Screen }) => (
        <section key={id} id={`assunto-${id}`} className={`ins-topic ${loading ? 'waiting' : ''}`} role="tabpanel" aria-labelledby={`aba-${id}`} hidden={id !== current.id}>
          <h2 className="ins-title">{name}</h2>
          <div className="ins-grid"><Screen data={data} /></div>
        </section>
      ))}
    </>
  );
}

/** Sem dado não se desenha gráfico: diz o que registrar e onde. */
function Missing({ title, children, to, action }: { title: string; children: ReactNode; to: string; action: string }) {
  return <Empty title={title} action={<Link className="btn" to={to}>{action}</Link>}>{children}</Empty>;
}

/** "de 90 dos 120 animais": só aparece quando a conta não pegou todo mundo. */
const partial = (counted: number, total: number, what: string) =>
  counted < total ? `Conta feita com ${number(counted)} de ${plural(total, 'animal', 'animais')}. ${what}` : undefined;

function useMonths(data: Insights) {
  return { labels: data.months.map(monthShort), titles: data.months.map(monthLong) };
}

// ----------------------------------------------------------------- rebanho

function Herd({ data }: { data: Insights }) {
  const { labels, titles } = useMonths(data);
  const herd = data.herd!;
  const months = herd.months;
  const change = herd.closing - herd.opening;
  const lost = months.map((month) => month.left + month.slaughtered);
  const came = months.map((month) => month.bought + month.arrived);
  const moved = months.some((month, index) => came[index]! + lost[index]! + month.born + month.died + month.registered > 0);
  const ages = data.ages!;
  const known = ages.total - ages.unknown;
  const names = ages.phases.map((phase) => PHASES.find((item) => item.id === phase.id)!);
  const sexes: Part[] = [{ name: 'Fêmeas', color: TAG }, { name: 'Machos', color: SKY }];
  const people = data.people ?? [];
  const old = months.some((month) => month.registered > 0);

  if (herd.opening === 0 && herd.closing === 0 && !moved) {
    return <section className="card full"><Missing title="Nenhum animal nesta fazenda" to="/rebanho" action="Cadastrar animais">Cadastre o rebanho e os gráficos aparecem aqui.</Missing></section>;
  }
  return (
    <>
      <ChartCard
        size="half" question="Quantos animais a fazenda tem?" answer={number(herd.closing)} unit={herd.closing === 1 ? 'animal hoje' : 'animais hoje'}
        detail={change === 0 ? `O mesmo número de ${date(data.from)}.` : `${number(Math.abs(change))} a ${change > 0 ? 'mais' : 'menos'} do que no começo de ${monthLong(data.months[0]!)}.`}
        numbers={{ head: ['Mês', 'No fim do mês'], rows: months.map((month, index) => [titles[index]!, month.balance]) }}
        note="Animal em viagem conta aqui até a chegada ser conferida."
      >
        <Trend labels={labels} titles={titles} values={months.map((month) => month.balance)} unit="no fim do mês" fromZero summary={`Saldo do rebanho mês a mês, de ${number(herd.opening)} para ${number(herd.closing)} animais`} />
      </ChartCard>

      <ChartCard
        size="half" question="O que entrou e o que saiu?"
        detail={moved ? 'Para cima, o que somou no rebanho. Para baixo, o que saiu dele.' : undefined}
        legend={moved ? [
          { name: 'Nasceram', color: SAGE }, { name: 'Chegaram ou foram comprados', color: SKY },
          ...(old ? [{ name: 'Cadastro de gado antigo', color: GRAY }] : []),
          { name: 'Saíram', color: TAG }, { name: 'Morreram', color: CLAY },
        ] : undefined}
        numbers={moved ? {
          head: ['Mês', 'Nasceram', 'Chegaram', 'Antigos', 'Saíram', 'Morreram'],
          rows: months.map((month, index) => [titles[index]!, month.born, came[index]!, month.registered, lost[index]!, month.died]),
        } : undefined}
      >
        {moved ? (
          <Columns
            labels={labels} titles={titles} unit="animais" summary="Entradas e saídas do rebanho por mês"
            series={[
              { name: 'Nasceram', color: SAGE, values: months.map((month) => month.born) },
              { name: 'Chegaram', color: SKY, values: came },
              { name: 'Cadastro antigo', color: GRAY, values: months.map((month) => month.registered) },
              { name: 'Saíram', color: TAG, values: lost, down: true },
              { name: 'Morreram', color: CLAY, values: months.map((month) => month.died), down: true },
            ]}
            details={(index) => {
              const month = months[index]!;
              return [
                { name: 'nasceram', value: number(month.born), color: SAGE },
                { name: 'comprados', value: number(month.bought), color: SKY },
                { name: 'chegaram de outra fazenda', value: number(month.arrived), color: SKY },
                { name: 'cadastro antigo', value: number(month.registered), color: GRAY },
                { name: 'saíram', value: number(month.left), color: TAG },
                { name: 'abatidos', value: number(month.slaughtered), color: TAG },
                { name: 'morreram', value: number(month.died), color: CLAY },
              ].filter((row) => row.value !== '0');
            }}
          />
        ) : <Missing title="Nada entrou nem saiu neste período" to="/rebanho" action="Ver animais">Nascimento, compra, embarque, morte e abate aparecem aqui.</Missing>}
      </ChartCard>

      <ChartCard
        size="half" question="Quantos machos e fêmeas em cada idade?" legend={known ? sexes : undefined}
        numbers={known ? {
          head: ['Idade', 'Fêmeas', 'Machos', 'Total'],
          rows: ages.phases.map((phase, index) => [names[index]!.group, phase.F, phase.M, phase.F + phase.M]),
        } : undefined}
        note={known ? partial(known, ages.total, 'Os outros estão sem data de nascimento.') : undefined}
      >
        {known
          ? <Split parts={sexes} rows={ages.phases.map((phase, index) => ({ label: names[index]!.group, note: `${ageRange(index)}: ${number(phase.F + phase.M)}`, values: [phase.F, phase.M] }))} />
          : <Missing title="Nenhum animal com data de nascimento" to="/rebanho" action="Ver animais">Corrija o cadastro com a data, mesmo aproximada.</Missing>}
      </ChartCard>

      {data.people && (
        <ChartCard
          size="half" question="Quem está registrando?" answer={number(people.reduce((sum, person) => sum + person.count, 0))} unit="registros no período"
          numbers={people.length ? { head: ['Pessoa', 'Registros', 'Último em'], rows: people.map((person) => [person.name, person.count, date(person.lastOn)]) } : undefined}
        >
          {people.length
            ? <Bars rows={people.slice(0, 7).map((person) => ({ label: person.name, value: person.count, note: `Último em ${date(person.lastOn)}` }))} />
            : <Missing title="Nenhum registro neste período" to="/pessoas" action="Ver pessoas">Quando o campo registrar pelo aplicativo, aparece quem fez.</Missing>}
        </ChartCard>
      )}
    </>
  );
}

const ageRange = (index: number) => index === 0 ? 'até 8 meses'
  : index === PHASES.length - 1 ? `mais de ${PHASES[index - 1]!.upTo} meses` : `${PHASES[index - 1]!.upTo + 1} a ${PHASES[index]!.upTo} meses`;

// -------------------------------------------------------------------- peso

function Weight({ data }: { data: Insights }) {
  const { labels, titles } = useMonths(data);
  const weight = data.weight!;
  const gains = weight.months.map((month) => month.gain);
  // Com um ou dois meses não há tendência para desenhar: fica o número e a tabela.
  const hasGain = gains.some((gain) => gain !== null);
  const bands = weight.bands.map((band) => ({ ...band, name: `${number(band.from)} a ${number(band.from + weight.bandKg - 1)} kg` }));
  const first = bands[0]?.from ?? 0;
  const over = weight.target === null || bands.length === 0 ? null
    : Math.min(bands.length, Math.max(0, (weight.target - first) / weight.bandKg));
  const lots = weight.lots.map((lot) => ({ label: lot.lot ?? 'Sem lote', value: lot.gain, note: plural(lot.animals, 'animal', 'animais') }));
  const last = weight.lastOn ? ` A última pesagem foi em ${date(weight.lastOn)}.` : '';
  return (
    <>
      <ChartCard
        size="large" question="Quanto o gado ganha de peso por dia?" answer={number(weight.gain, 2)} unit="kg por animal, por dia"
        detail={weight.compared ? `Média de ${plural(weight.compared, 'animal pesado', 'animais pesados')} duas vezes ou mais no período.` : undefined}
        numbers={hasGain ? {
          head: ['Mês', 'Animais pesados', 'Com peso anterior', 'Ganho por dia (kg)'],
          rows: weight.months.map((month, index) => [titles[index]!, month.weighed, month.compared, number(month.gain, 2)]),
        } : undefined}
        note={hasGain ? 'Cada pesagem é comparada com a anterior do mesmo animal e entra no mês da mais nova.' : undefined}
      >
        {hasGain ? gains.filter((gain) => gain !== null).length > 2 && (
          <Trend
            labels={labels} titles={titles} values={gains} unit="kg por dia" digits={2} fromZero summary="Ganho de peso por dia em cada mês"
            details={(index) => [
              { name: 'kg por dia', value: number(gains[index], 2), color: SAGE },
              { name: 'animais comparados', value: number(weight.months[index]!.compared) },
            ]}
          />
        ) : <Missing title="Falta a segunda pesagem" to="/rebanho" action="Pesar animais">{`O ganho aparece quando o mesmo animal é pesado em dois dias diferentes.${last}`}</Missing>}
      </ChartCard>

      <ChartCard
        size="small" question="Qual lote ganha mais?"
        numbers={lots.length ? { head: ['Lote', 'Animais', 'Ganho por dia (kg)'], rows: weight.lots.map((lot) => [lot.lot ?? 'Sem lote', lot.animals, number(lot.gain, 3)]) } : undefined}
        note={lots.length ? 'O lote é o de hoje. Igual ao relatório de ganho de peso.' : undefined}
      >
        {lots.length
          ? <Bars digits={2} rows={lots.slice(0, 8)} />
          : <Missing title="Nenhum lote com duas pesagens" to="/lotes" action="Ver lotes">Pese o lote duas vezes neste período para comparar.</Missing>}
      </ChartCard>

      <ChartCard
        size="full" question={weight.target === null ? 'Quanto pesam os animais?' : 'Quantos já têm peso de venda?'}
        answer={weight.weighed === 0 ? undefined : weight.ready === null ? undefined : number(weight.ready)}
        unit={`${weight.ready === 1 ? 'animal' : 'animais'} com ${number(weight.target)} kg ou mais`}
        detail={weight.weighed > 0 && weight.target === null
          ? <>Diga em <Link to="/ajustes">Ajustes</Link> qual é o peso de venda para ver quantos já chegaram nele.</> : undefined}
        numbers={bands.length ? { head: ['Faixa de peso', 'Animais'], rows: bands.map((band) => [band.name, band.count]) } : undefined}
        note={weight.weighed ? [partial(weight.weighed, weight.total, 'Os outros nunca foram pesados.'), 'Vale o último peso de cada um.'].filter(Boolean).join(' ') : undefined}
      >
        {bands.length ? (
          <Columns
            wide labels={bands.map((band) => number(band.from))} titles={bands.map((band) => band.name)} unit={'animais'}
            series={[{ name: 'Animais', color: SAGE, values: bands.map((band) => band.count) }]}
            mark={over === null ? undefined : { at: over, label: `Venda: ${number(weight.target)} kg` }}
            summary="Quantos animais há em cada faixa de peso"
          />
        ) : <Missing title="Nenhum animal pesado" to="/rebanho" action="Pesar animais">Registre a primeira pesagem pelo aplicativo ou pela ficha do animal.</Missing>}
      </ChartCard>
    </>
  );
}

// ---------------------------------------------------------------- sanidade

const DOSES: Part[] = [
  { name: 'Em dia', color: SAGE }, { name: 'Vence em 30 dias', color: SKY }, { name: 'Atrasada', color: CLAY }, { name: 'Sem data de nascimento', color: GRAY },
];

function Health({ data }: { data: Insights }) {
  const { animals, late, unknown, rules } = data.vaccines!;
  const known = animals - unknown;
  const causes = data.herd?.deathCauses ?? [];
  const deaths = causes.reduce((sum, item) => sum + item.count, 0);
  const some = rules.some((rule) => rule.unknown > 0);
  return (
    <>
      <ChartCard
        size="large" question="As vacinas estão em dia?" answer={animals ? number(known - late) : undefined} unit={`de ${plural(known, 'animal', 'animais')} com tudo em dia`}
        detail={late ? <>{plural(late, 'animal tem', 'animais têm')} pelo menos uma dose atrasada. <Link to="/calendario">Ver quais</Link></> : undefined}
        legend={animals ? DOSES.slice(0, some ? 4 : 3) : undefined}
        numbers={animals ? {
          head: ['Regra', 'Em dia', 'Vence em 30 dias', 'Atrasada', 'Sem nascimento'],
          rows: rules.map((rule) => [rule.name, rule.ok, rule.soon, rule.late, rule.unknown]),
        } : undefined}
        note={animals ? `A mesma conta do Calendário.${unknown ? ` ${plural(unknown, 'animal fica', 'animais ficam')} de fora por falta da data de nascimento.` : ''}` : undefined}
      >
        {animals ? (
          <Split parts={DOSES} rows={rules.map((rule) => {
            const total = rule.ok + rule.soon + rule.late + rule.unknown;
            return { label: rule.name, note: total ? plural(total, 'animal', 'animais') : 'nenhum animal nesta regra', values: [rule.ok, rule.soon, rule.late, rule.unknown] };
          })}
          />
        ) : rules.length
          ? <Missing title="Nenhum animal se encaixa nas regras" to="/calendario" action="Ver regras">Confira a idade e o sexo pedidos em cada regra.</Missing>
          : <Missing title="O calendário ainda não tem regras" to="/calendario" action="Montar calendário">Diga quais vacinas a fazenda dá e de quanto em quanto tempo.</Missing>}
      </ChartCard>

      {data.herd && (
        <ChartCard
          size="small" question="De que os animais morreram?" answer={deaths ? number(deaths) : undefined} unit={deaths === 1 ? 'morte no período' : 'mortes no período'}
          numbers={deaths ? { head: ['Causa', 'Mortes'], rows: causes.map((item) => [label(DEATH_CAUSES, item.cause), item.count]) } : undefined}
        >
          {deaths
            ? <Bars rows={causes.map((item) => ({ label: label(DEATH_CAUSES, item.cause), value: item.count }))} />
            : <Empty title="Nenhuma morte registrada">Entre {date(data.from)} e {date(data.today)}.</Empty>}
        </ChartCard>
      )}
    </>
  );
}

// -------------------------------------------------------------- reprodução

const FEMALES: Part[] = [
  { name: 'Prenhes', color: SAGE }, { name: 'Cobertas, sem exame', color: SKY }, { name: 'Paridas', color: TAG }, { name: 'Vazias', color: GRAY },
];

function Breeding({ data }: { data: Insights }) {
  const { labels, titles } = useMonths(data);
  const { females, situations, calvings, overdue, withoutDate, later } = data.reproduction!;
  const values = [situations.PREGNANT, situations.SERVED, situations.CALVED, situations.OPEN];
  const followed = females - situations.NONE;
  const due = calvings.reduce((sum, item) => sum + item.count, 0);
  const born = data.herd?.months.map((month) => month.born) ?? [];
  const births = born.reduce((sum, count) => sum + count, 0);
  const rest = [
    overdue > 0 && `${plural(overdue, 'parto já passou', 'partos já passaram')} da data prevista.`,
    withoutDate > 0 && `${plural(withoutDate, 'fêmea prenhe', 'fêmeas prenhes')} sem data prevista.`,
    later > 0 && `${plural(later, 'parto fica', 'partos ficam')} para depois.`,
  ].filter(Boolean).join(' ');
  return (
    <>
      <ChartCard
        size="full" question="Quantas fêmeas estão prenhes?" answer={followed ? number(situations.PREGNANT) : undefined}
        unit={`de ${plural(followed, 'fêmea acompanhada', 'fêmeas acompanhadas')}`} legend={followed ? FEMALES : undefined}
        numbers={followed ? { head: ['Situação', 'Fêmeas'], rows: FEMALES.map((part, index) => [part.name, values[index]!]) } : undefined}
        note={followed && situations.NONE ? `${plural(situations.NONE, 'fêmea não tem', 'fêmeas não têm')} registro de reprodução e ${situations.NONE === 1 ? 'fica' : 'ficam'} fora da conta.` : undefined}
      >
        {followed
          ? <Split parts={FEMALES} rows={[{ values }]} />
          : <Missing title="Nenhuma fêmea acompanhada" to="/reproducao" action="Registrar reprodução">Registre a cobertura, a inseminação ou o exame de prenhez.</Missing>}
      </ChartCard>

      <ChartCard
        size="half" question="Quando os bezerros vão nascer?" answer={due ? number(due) : undefined} unit={due === 1 ? 'parto previsto' : 'partos previstos'}
        numbers={due ? { head: ['Mês', 'Partos previstos'], rows: calvings.map((item) => [monthLong(item.month), item.count]) } : undefined}
        note={rest || undefined}
      >
        {due ? (
          <Columns
            labels={calvings.map((item) => monthShort(item.month))} titles={calvings.map((item) => monthLong(item.month))} unit="partos previstos"
            series={[{ name: 'Partos previstos', color: SAGE, values: calvings.map((item) => item.count) }]} summary="Partos previstos por mês"
          />
        ) : <Missing title="Nenhum parto previsto" to="/reproducao" action="Registrar exame de prenhez">A previsão aparece quando o exame dá prenhe.</Missing>}
      </ChartCard>

      {data.herd && (
        <ChartCard
          size="half" question="Quantos nasceram?" answer={births ? number(births) : undefined} unit={births === 1 ? 'nascimento no período' : 'nascimentos no período'}
          numbers={births ? { head: ['Mês', 'Nascimentos'], rows: titles.map((title, index) => [title, born[index]!]) } : undefined}
        >
          {births
            ? <Columns labels={labels} titles={titles} unit="nascimentos" series={[{ name: 'Nascimentos', color: SAGE, values: born }]} summary="Nascimentos por mês" />
            : <Missing title="Nenhum nascimento neste período" to="/reproducao" action="Registrar parto">Bezerro cadastrado como nascido na fazenda aparece aqui.</Missing>}
        </ChartCard>
      )}
    </>
  );
}

// ------------------------------------------------------------------ pastos

function Pastures({ data }: { data: Insights }) {
  const stock = data.paddocks;
  const used = (stock?.paddocks ?? []).filter((paddock) => paddock.animals > 0).sort((a, b) => (b.perHa ?? 0) - (a.perHa ?? 0));
  const empty = (stock?.paddocks.length ?? 0) - used.length;
  const placed = used.reduce((sum, paddock) => sum + paddock.animals, 0);
  return (
    <>
      {stock && (
        <ChartCard
          size="half" question="Qual pasto está mais cheio?" answer={used.length ? number(used[0]!.perHa, 2) : undefined} unit={used.length ? `cabeças por hectare em ${used[0]!.name}` : undefined}
          numbers={stock.paddocks.length ? {
            head: ['Pasto', 'Animais', 'Hectares', 'Cabeças/ha', 'UA/ha'],
            rows: [...stock.paddocks].sort((a, b) => (b.perHa ?? 0) - (a.perHa ?? 0)).map((paddock) =>
              [paddock.name, paddock.animals, number(paddock.areaHa, 1), number(paddock.perHa, 2), number(paddock.unitsPerHa, 2)]),
          } : undefined}
          note={used.length ? [
            empty > 0 && `${plural(empty, 'pasto está vazio', 'pastos estão vazios')}.`,
            stock.withoutPaddock > 0 && `${plural(stock.withoutPaddock, 'animal está', 'animais estão')} sem pasto marcado.`,
            'UA é 450 kg de peso vivo e só aparece no pasto em que todos foram pesados.',
          ].filter(Boolean).join(' ') : undefined}
        >
          {used.length ? (
            <Bars digits={2} rows={used.slice(0, 10).map((paddock) => ({
              label: paddock.name, value: paddock.perHa ?? 0,
              note: `${plural(paddock.animals, 'animal', 'animais')} em ${number(paddock.areaHa, 1)} ha`,
            }))}
            />
          ) : stock.paddocks.length
            ? <Missing title="Nenhum animal solto em pasto" to="/pastos" action="Ver pastos">{placed === 0 ? 'Diga em qual pasto está cada lote.' : ''}</Missing>
            : <Missing title="Nenhum pasto desenhado" to="/pastos" action="Desenhar pastos">Desenhe os pastos no mapa para saber a área de cada um.</Missing>}
        </ChartCard>
      )}
      {data.trough && <Trough trough={data.trough} />}
    </>
  );
}

const MOMENTS: Record<string, string> = { MORNING: 'manhã', AFTERNOON: 'tarde', NIGHT: 'noite' };

/** Pasto por dia, com a última nota do dia. A escala é da fazenda: nota escrita, cor só de apoio. */
function Trough({ trough }: { trough: NonNullable<Insights['trough']> }) {
  const readings = trough.paddocks.flatMap((paddock) => paddock.readings);
  const grades = [...new Map(readings.map((reading) => [reading.score, reading.meaning])).entries()].sort((a, b) => a[0] - b[0]);
  const high = Math.max(3, ...grades.map(([score]) => score));
  const tone = (score: number) => ({ '--level': `${Math.round((score / high) * 100)}%` }) as CSSProperties;
  const text = (score: number) => number(score, Number.isInteger(score) ? 0 : 1);
  return (
    <ChartCard
      size="half" question="Quanto sobrou no cocho?" detail={readings.length ? 'A última nota de cada dia, nos últimos 14 dias.' : undefined}
      note={readings.length ? 'Quanto mais forte a cor, mais sobra. Quadrado vazio é dia sem leitura.' : undefined}
    >
      {readings.length ? (
        <>
          <table className="ins-trough">
            <thead>
              <tr><th scope="col"><span className="sr-only">Pasto</span></th>{trough.days.map((day) => <th key={day} scope="col">{day.slice(8)}</th>)}</tr>
            </thead>
            <tbody>
              {trough.paddocks.map((paddock) => (
                <tr key={paddock.id}>
                  <th scope="row">{paddock.name}</th>
                  {trough.days.map((day) => {
                    const today = paddock.readings.filter((reading) => reading.day === day);
                    const last = today.at(-1);
                    if (!last) return <td key={day}><i className="none"><span className="sr-only">sem leitura</span></i></td>;
                    return (
                      <td key={day}>
                        <i className={last.score / high > 0.75 ? 'dark' : undefined} style={tone(last.score)} title={`${date(day)}: ${today.map((reading) => `${MOMENTS[reading.moment] ?? ''} ${text(reading.score)} (${reading.meaning})`).join(', ')}`}>{text(last.score)}</i>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="ins-grades">
            {grades.map(([score, meaning]) => <li key={score}><i className={score / high > 0.75 ? 'dark' : undefined} style={tone(score)}>{text(score)}</i>{meaning}</li>)}
          </ul>
        </>
      ) : (
        <Missing title={trough.lastOn ? 'Nenhuma leitura nos últimos 14 dias' : 'Nenhuma leitura de cocho'} to="/cocho" action="Ler o cocho">
          {trough.lastOn ? `A última foi em ${date(trough.lastOn)}.` : 'Dê a nota do cocho antes do trato e acompanhe a sobra dia a dia.'}
        </Missing>
      )}
    </ChartCard>
  );
}

// -------------------------------------------------------------- transporte

/** Viagem de teste ou de porteira a porteira: "0 h" pareceria erro. */
/** Viagem entre fazendas vizinhas se conta em minutos: em horas, tudo viraria zero. */
function duration(months: { averageHours: number | null }[]) {
  const short = months.every((month) => (month.averageHours ?? 0) < 2);
  const scale = (value: number | null) => value === null || !short ? value : value * 60;
  return {
    unit: short ? 'minutos' : 'horas', digits: short ? 0 : 1, scale,
    text: (value: number | null) => {
      if (value === null) return NONE;
      return short && value * 60 < 1 ? 'menos de 1' : number(scale(value)!, short ? 0 : 1);
    },
  };
}

function Transport({ data }: { data: Insights }) {
  const { labels, titles } = useMonths(data);
  const trips = data.trips!;
  const time = duration(trips.months);
  const incoming = trips.months.some((month) => month.in > 0);
  const last = trips.lastOn ? `A última saiu em ${date(trips.lastOn)}.` : 'Monte o embarque e registre a saída do caminhão.';
  return (
    <>
      <ChartCard
        size="large" question="Quantas viagens foram feitas?" answer={trips.trips ? number(trips.trips) : undefined} unit={`${trips.trips === 1 ? 'viagem' : 'viagens'}, com ${plural(trips.animals, 'animal', 'animais')}`}
        legend={trips.trips && incoming ? [{ name: 'Saíram daqui', color: SKY }, { name: 'Vieram para cá', color: SAGE }] : undefined}
        numbers={trips.trips ? {
          head: ['Mês', 'Saíram', 'Vieram', 'Animais', `Tempo médio (${time.unit})`],
          rows: trips.months.map((month, index) => [titles[index]!, month.out, month.in, month.animals, time.text(month.averageHours)]),
        } : undefined}
        note={trips.trips ? 'Embarque em preparo ou cancelado não entra.' : undefined}
      >
        {trips.trips ? (
          <Columns
            labels={labels} titles={titles} unit="viagens" summary="Viagens por mês"
            series={[
              { name: 'Saíram daqui', color: SKY, values: trips.months.map((month) => month.out) },
              ...(incoming ? [{ name: 'Vieram para cá', color: SAGE, values: trips.months.map((month) => month.in) }] : []),
            ]}
            details={(index) => {
              const month = trips.months[index]!;
              return [
                { name: 'saíram', value: number(month.out), color: SKY },
                ...(incoming ? [{ name: 'vieram', value: number(month.in), color: SAGE }] : []),
                { name: 'animais', value: number(month.animals) },
              ];
            }}
          />
        ) : <Missing title="Nenhuma viagem neste período" to="/embarques" action="Montar embarque">{last}</Missing>}
      </ChartCard>

      <ChartCard
        size="small" question="Quanto tempo leva uma viagem?" answer={trips.finished ? time.text(trips.averageHours) : undefined} unit={`${(trips.averageHours ?? 0) * 60 < 1 ? 'minuto' : time.unit}, em média`}
        detail={trips.finished ? `Da saída até a chegada conferida, em ${plural(trips.finished, 'viagem encerrada', 'viagens encerradas')}.` : undefined}
        numbers={trips.finished ? { head: ['Mês', `Tempo médio (${time.unit})`], rows: trips.months.map((month, index) => [titles[index]!, time.text(month.averageHours)]) } : undefined}
      >
        {trips.finished
          ? trips.months.some((month) => (month.averageHours ?? 0) * 60 >= 1) && <Trend labels={labels} titles={titles} values={trips.months.map((month) => time.scale(month.averageHours))} unit={time.unit} digits={time.digits} fromZero summary="Tempo médio de viagem por mês" />
          : <Missing title="Nenhuma viagem encerrada" to="/embarques" action="Ver embarques">O tempo aparece quando a chegada é conferida.</Missing>}
      </ChartCard>
    </>
  );
}
