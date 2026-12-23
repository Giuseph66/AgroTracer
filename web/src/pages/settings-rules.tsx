import { ArrowDown, ArrowUp, Baby, CalendarClock, Equal, FileText, FlaskConical, Hand, Milk, Minus, Plus, RotateCcw, ScrollText, Smartphone, Trash2, type LucideIcon } from 'lucide-react';
import { useState } from 'react';

import { number, plural } from '../lib/format';
import type { Settings, SettingsAnswer, TroughGrade } from '../lib/settings';
import { useAlerts } from '../ui/attention';
import { Cow, Scale, Truck } from '../ui/field-icons';
import { Badge, Button, Card } from '../ui/kit';

type Props = SettingsAnswer & { onChange: (values: Partial<Settings>) => void };

/** Número no meio da frase. Fora da faixa volta para o limite ao sair do campo. */
function Amount({ label, value, min, max, step = 1, empty, onChange }: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  step?: number;
  /** Campo que pode ficar vazio. */
  empty?: boolean;
  onChange: (value: number | null) => void;
}) {
  const [typing, setTyping] = useState<string | null>(null);
  const fit = (next: number) => Math.min(max, Math.max(min, Math.round(next)));
  const finish = () => {
    if (typing === null) return;
    if (typing !== '') onChange(fit(Number(typing)));
    else if (empty) onChange(null);
    setTyping(null);
  };
  return (
    <span className="amount">
      <button type="button" aria-label={`Diminuir: ${label}`} disabled={value === null || value <= min} onClick={() => onChange(fit(value! - step))}><Minus size={18} aria-hidden /></button>
      <input
        inputMode="numeric" aria-label={label} title={`De ${number(min)} a ${number(max)}`} placeholder="—"
        value={typing ?? value ?? ''}
        onChange={(event) => {
          const text = event.target.value.replace(/\D/g, '').slice(0, 4);
          setTyping(text);
          // Dentro da faixa já vale: a barra de salvar aparece enquanto a pessoa digita.
          if (text !== '' && Number(text) >= min && Number(text) <= max) onChange(Number(text));
        }}
        onBlur={finish}
        onKeyDown={(event) => { if (event.key === 'Enter') finish(); }}
      />
      <button type="button" aria-label={`Aumentar: ${label}`} disabled={value !== null && value >= max} onClick={() => onChange(value === null ? min : fit(value + step))}><Plus size={18} aria-hidden /></button>
    </span>
  );
}

type DaysKey = 'alerts.documentDays' | 'alerts.gtaDays' | 'alerts.noWeightDays' | 'alerts.calvingDays'
  | 'alerts.withdrawalDays' | 'alerts.silentDeviceDays' | 'alerts.examDays';

/** Os limites são os mesmos da API (settings.rules.ts). `alerts`: avisos que este prazo comanda. */
const DAYS: Record<DaysKey, { icon: LucideIcon; before: string; after?: string; min: number; max: number; step?: number; alerts: string[] }> = {
  'alerts.documentDays': { icon: FileText, before: 'Avisar quando documento, CNH, licenciamento ou RNTRC vence em', min: 1, max: 180, step: 5, alerts: ['documents', 'driver-license', 'vehicle-license', 'rntrc'] },
  'alerts.gtaDays': { icon: ScrollText, before: 'Avisar quando a GTA de uma viagem aberta vence em', min: 1, max: 15, alerts: ['gta-expiring'] },
  'alerts.examDays': { icon: FlaskConical, before: 'Avisar quando um exame espera resultado há', min: 1, max: 90, alerts: ['pending-exam'] },
  'alerts.silentDeviceDays': { icon: Smartphone, before: 'Avisar quando um celular fica sem dar sinal por', min: 1, max: 60, alerts: ['silent-devices'] },
  'alerts.noWeightDays': { icon: Scale, before: 'Avisar quando um animal passa sem pesagem mais de', min: 15, max: 365, step: 5, alerts: ['no-weight'] },
  'alerts.calvingDays': { icon: Baby, before: 'Avisar dos partos previstos para os próximos', min: 1, max: 60, alerts: ['calving'] },
  'alerts.withdrawalDays': { icon: CalendarClock, before: 'Avisar quando um animal sai da carência em até', min: 1, max: 30, alerts: ['withdrawal-ending'] },
};

export function AlertsPart({ values, canEdit, onChange }: Props) {
  const alerts = useAlerts().data;
  /** O que o prazo salvo apanha hoje nesta fazenda: ajuda a escolher o número. */
  const today = (keys: string[]) => {
    if (!alerts) return null;
    const count = alerts.filter((item) => keys.includes(item.key.split(':')[0]!)).reduce((sum, item) => sum + item.count, 0);
    return count === 0 ? <span className="soft small">Hoje, nenhum</span> : <Badge tone="tag">Hoje, {number(count)}</Badge>;
  };
  const line = (key: DaysKey) => {
    const { icon: Icon, before, min, max, step, alerts: keys } = DAYS[key];
    const value = values[key];
    return (
      <li key={key} data-guia="ajustes-avisos">
        <i><Icon size={22} aria-hidden /></i>
        <p>
          {before}{' '}
          <span className="nowrap">
            {canEdit
              ? <Amount label={`${before}, em dias`} value={value} min={min} max={max} step={step} onChange={(next) => next !== null && onChange({ [key]: next })} />
              : <b className="amount-read">{value}</b>}
            {' '}{value === 1 ? 'dia' : 'dias'}
          </span>
        </p>
        {today(keys)}
      </li>
    );
  };
  const weight = values['herd.targetWeightKg'];
  return (
    <div className="grid-2">
      <Card title="Documentos e aparelhos" flush>
        <ul className="sentences">
          {(['alerts.documentDays', 'alerts.gtaDays', 'alerts.examDays', 'alerts.silentDeviceDays'] as const).map(line)}
        </ul>
      </Card>
      <Card title="Rebanho" flush>
        <ul className="sentences">
          {(['alerts.noWeightDays', 'alerts.calvingDays', 'alerts.withdrawalDays'] as const).map(line)}
          <li>
            <i><Milk size={22} aria-hidden /></i>
            <p>
              Cobrar o desmame do bezerro a partir de{' '}
              <span className="nowrap">
                {canEdit
                  ? <Amount label="Idade do desmame, em meses" value={values['alerts.weaningMonths']} min={3} max={12} onChange={(next) => next !== null && onChange({ 'alerts.weaningMonths': next })} />
                  : <b className="amount-read">{values['alerts.weaningMonths']}</b>}
                {' '}meses
              </span>
              <small>A lista fica em Reprodução.</small>
            </p>
          </li>
          <li>
            <i><Cow size={24} aria-hidden /></i>
            <p>
              {!canEdit && weight === null ? 'Nenhum peso de venda escolhido' : (
                <>
                  Avisar quando um animal chega no peso de venda, de{' '}
                  <span className="nowrap">
                    {canEdit
                      ? <Amount label="Peso de venda, em quilos" value={weight} min={100} max={1500} step={10} empty onChange={(next) => onChange({ 'herd.targetWeightKg': next })} />
                      : <b className="amount-read">{number(weight)}</b>}
                    {' '}kg
                  </span>
                </>
              )}
              {canEdit && <small>Vazio, o site não avisa.</small>}
            </p>
            {weight !== null && today(['sale-weight'])}
          </li>
        </ul>
      </Card>
    </div>
  );
}

type Need = 'OFF' | 'WARN' | 'BLOCK';
const NEEDS: { value: Need; label: string }[] = [
  { value: 'OFF', label: 'Não pedir' },
  { value: 'WARN', label: 'Só avisar' },
  { value: 'BLOCK', label: 'Não deixar sair' },
];
const REQUIREMENTS: { key: 'shipment.requireGta' | 'shipment.requireInvoice' | 'shipment.requireLoaded'; name: string; options: Need[]; says: Partial<Record<Need, string>> }[] = [
  {
    key: 'shipment.requireGta', name: 'GTA', options: ['WARN', 'BLOCK'],
    says: { WARN: 'Sem a guia, o site avisa e o caminhão pode sair.', BLOCK: 'Sem a guia, o caminhão não sai.' },
  },
  {
    key: 'shipment.requireInvoice', name: 'Nota fiscal', options: ['OFF', 'WARN', 'BLOCK'],
    says: { OFF: 'A pasta do embarque não pede a nota.', WARN: 'Sem a nota, o site avisa e o caminhão pode sair.', BLOCK: 'Sem a nota, o caminhão não sai.' },
  },
  {
    key: 'shipment.requireLoaded', name: 'Conferência do carregamento', options: ['WARN', 'BLOCK'],
    says: { WARN: 'Sem contar os animais no caminhão, o site avisa e ele pode sair.', BLOCK: 'Sem contar os animais no caminhão, ele não sai.' },
  },
];

const EVERY = [15, 30, 60, 120];
const everyText = (seconds: number) => seconds < 60 ? `${seconds} segundos` : plural(seconds / 60, 'minuto', 'minutos');

export function ShipmentPart({ values, canEdit, onChange }: Props) {
  const on = values['tracking.enabled'];
  const every = values['tracking.intervalSeconds'];
  return (
    <div className="grid-2">
      <Card title="Para o caminhão sair" flush>
        <ul className="needs">
          {REQUIREMENTS.map(({ key, name, options, says }) => {
            const value = values[key] as Need;
            return (
              <li key={key} data-guia="ajustes-embarque">
                <Gate need={value} />
                <div>
                  <h3>{name}</h3>
                  <p className="soft">{says[value]}</p>
                </div>
                {canEdit
                  ? <Segments label={name} value={value} options={NEEDS.filter((item) => options.includes(item.value))} onChange={(next) => onChange({ [key]: next })} />
                  : <Badge tone={value === 'BLOCK' ? 'warn' : 'plain'}>{NEEDS.find((item) => item.value === value)!.label}</Badge>}
              </li>
            );
          })}
        </ul>
      </Card>
      <Card title="No caminho" flush>
        <div className={`track ${on ? 'on' : ''}`} aria-hidden>
          <i /><i /><i /><i /><i /><Truck size={38} />
        </div>
        <div className="track-body">
          <label className="switch-row" data-guia="ajustes-rastreio">
            <span>
              <strong>Rastrear pelo celular do motorista</strong>
              <small>{on ? 'Só durante a viagem, e só quem é daqui vê no mapa.' : 'Desligado: o mapa mostra só os avisos que o motorista mandar.'}</small>
            </span>
            {canEdit
              ? <input type="checkbox" role="switch" className="switch" checked={on} onChange={(event) => onChange({ 'tracking.enabled': event.target.checked })} />
              : <Badge tone={on ? 'ok' : 'plain'}>{on ? 'Ligado' : 'Desligado'}</Badge>}
          </label>
          {on && (
            <div className="track-every">
              <h3>O celular manda a posição a cada{canEdit ? '' : ` ${everyText(every)}`}</h3>
              {canEdit && (
                <Segments
                  label="De quanto em quanto tempo" value={String(every)}
                  options={EVERY.map((seconds) => ({ value: String(seconds), label: everyText(seconds) }))}
                  onChange={(next) => onChange({ 'tracking.intervalSeconds': Number(next) })}
                />
              )}
              <p className="soft small">{number(3600 / every)} pontos por hora de viagem. Tempo menor mostra melhor o caminho e gasta mais bateria e internet.</p>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div className="segments" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label key={option.value}>
          <input type="radio" name={label} checked={option.value === value} onChange={() => onChange(option.value)} />
          {option.label}
        </label>
      ))}
    </div>
  );
}

/** A porteira: aberta deixa passar, fechada segura o caminhão. */
function Gate({ need }: { need: Need }) {
  return (
    <svg className={`porteira ${need.toLowerCase()}`} viewBox="0 0 64 48" width={64} height={48} aria-hidden>
      <path className="porteira-ground" d="M2 44h60" />
      <g className="porteira-leaf"><path d="M10 14h44M10 22h44M10 30h44M10 38h44M10 14v24M54 14v24M10 38L54 14" /></g>
      <path className="porteira-post" d="M8 6v38M56 6v38" />
    </svg>
  );
}

const SCORES = Array.from({ length: 11 }, (_, index) => index / 2);
const scoreText = (score: number) => String(score).replace('.', ',');

export function troughProblem(scale: TroughGrade[] | undefined): string {
  const blank = scale?.find((grade) => !grade.label.trim());
  return blank ? `Dê um nome para a nota ${scoreText(blank.score)}` : '';
}

const MOVES = { up: 'Aumentar', same: 'Manter', down: 'Diminuir', none: 'Conferir antes' };
type Move = keyof typeof MOVES;
const moveOf = ({ adjustPct }: TroughGrade): Move => adjustPct === null ? 'none' : adjustPct > 0 ? 'up' : adjustPct < 0 ? 'down' : 'same';
const MOVE_ICONS: Record<Move, LucideIcon> = { up: ArrowUp, same: Equal, down: ArrowDown, none: Hand };
const moveText = (grade: TroughGrade) => {
  const move = moveOf(grade);
  return move === 'none' ? 'Conferir antes de mudar' : move === 'same' ? 'Manter o trato' : `${MOVES[move]} ${scoreText(Math.abs(grade.adjustPct!))}%`;
};

export function TroughPart({ values, defaults, canEdit, onChange }: Props) {
  const scale = values['trough.scale'];
  const change = (next: TroughGrade[]) => onChange({ 'trough.scale': next });
  const edit = (index: number, part: Partial<TroughGrade>) => change(scale.map((grade, at) => at === index ? { ...grade, ...part } : grade));
  const free = SCORES.filter((score) => !scale.some((grade) => grade.score === score));
  // A nota nova vai para o fim da escala; sem lugar no fim, ocupa a primeira falha.
  const next = free.find((score) => score > scale.at(-1)!.score) ?? free[0];
  const standard = JSON.stringify(scale) === JSON.stringify(defaults['trough.scale']);
  return (
    <Card flush>
      <div className="scale-head">
        <p>
          Quem olha o cocho escolhe uma destas notas, e o sistema sugere o que fazer com o trato.
          {' '}<span className="soft">Mudar a escala vale daqui para a frente: a leitura já feita guarda o que a nota queria dizer no dia.</span>
        </p>
        {canEdit && <Button icon={RotateCcw} disabled={standard} onClick={() => change(defaults['trough.scale'])}>Voltar ao padrão</Button>}
      </div>
      <ol className={`scale ${canEdit ? '' : 'read'}`}>
        {scale.map((grade, index) => {
          const move = moveOf(grade);
          const MoveIcon = MOVE_ICONS[move];
          const name = `da nota ${scoreText(grade.score)}`;
          return (
            <li key={index}>
              <TroughFigure score={grade.score} />
              {canEdit ? (
                <>
                  <select
                    className="scale-score" aria-label={`Nota, linha ${index + 1}`} value={grade.score}
                    onChange={(event) => edit(index, { score: Number(event.target.value) })}
                  >
                    {/* Só o que cabe entre as vizinhas: a escala nunca sai de ordem. */}
                    {SCORES.filter((score) => score > (scale[index - 1]?.score ?? -1) && score < (scale[index + 1]?.score ?? 6))
                      .map((score) => <option key={score} value={score}>{scoreText(score)}</option>)}
                  </select>
                  <input className="scale-label" aria-label={`Nome ${name}`} placeholder="Como o cocho está" maxLength={60} value={grade.label} onChange={(event) => edit(index, { label: event.target.value })} />
                  <div className={`scale-move ${move}`}>
                    <MoveIcon size={19} aria-hidden />
                    <select
                      aria-label={`O que fazer com o trato ${name}`} value={move}
                      onChange={(event) => edit(index, { adjustPct: { up: 5, same: 0, down: -5, none: null }[event.target.value as Move] })}
                    >
                      {(Object.keys(MOVES) as Move[]).map((key) => <option key={key} value={key}>{MOVES[key]}</option>)}
                    </select>
                    {(move === 'up' || move === 'down') && (
                      <>
                        <Amount
                          label={`Quanto mudar o trato ${name}, em por cento`} value={Math.abs(grade.adjustPct!)} min={1} max={move === 'up' ? 20 : 50}
                          onChange={(percent) => percent !== null && edit(index, { adjustPct: move === 'up' ? percent : -percent })}
                        />
                        <span aria-hidden>%</span>
                      </>
                    )}
                  </div>
                  <Button
                    variant="quiet" icon={Trash2} aria-label={`Tirar a nota ${scoreText(grade.score)}`} title="Tirar a nota"
                    disabled={scale.length <= 3} onClick={() => change(scale.filter((_, at) => at !== index))}
                  />
                </>
              ) : (
                <>
                  <b className="scale-score">{scoreText(grade.score)}</b>
                  <strong className="scale-label">{grade.label}</strong>
                  <span className={`scale-move ${move}`}><MoveIcon size={19} aria-hidden />{moveText(grade)}</span>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {canEdit && (
        <div className="scale-foot">
          <Button
            icon={Plus} disabled={scale.length >= 7 || next === undefined}
            onClick={() => change([...scale, { score: next!, label: '', adjustPct: null }].sort((a, b) => a.score - b.score))}
          >
            Acrescentar nota
          </Button>
          <span className="soft small">De 3 a 7 notas. O padrão segue a tabela da Elanco, de 2013.</span>
        </div>
      )}
    </Card>
  );
}

/** Quanto sobra no desenho. Entre os pontos da tabela vai em linha reta. */
function leftover(score: number) {
  const points = [[0, 0], [0.5, 0.06], [1, 0.16], [2, 0.32], [3, 0.6], [5, 1]] as const;
  const at = points.findIndex(([value]) => value >= score);
  if (at <= 0) return 0;
  const [x0, y0] = points[at - 1]!;
  const [x1, y1] = points[at]!;
  return y0 + ((score - x0) / (x1 - x0)) * (y1 - y0);
}

/** O cocho visto de lado, com a sobra da nota. */
function TroughFigure({ score }: { score: number }) {
  return (
    <svg className="trough" viewBox="0 0 96 52" width={96} height={52} aria-hidden>
      <clipPath id={`cocho-${score}`}><path d="M10 12h76l-9 26H19z" /></clipPath>
      <path className="trough-in" d="M10 12h76l-9 26H19z" />
      <g clipPath={`url(#cocho-${score})`}>
        <path className="trough-feed" style={{ transform: `translateY(${(1 - leftover(score)) * 31}px)` }} d="M0 13q8-5 16-1t16-1 16 1 16-1 16 1 16 0v40H0z" />
      </g>
      <path className="trough-wall" d="M6 10l12 30h60l12-30M24 40l-4 9M72 40l4 9" />
    </svg>
  );
}
