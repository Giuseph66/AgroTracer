import './devices.css';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, date, dateTime, number, plural } from '../lib/format';
import { EVENTS, PROBLEMS } from '../lib/labels';
import { useList } from '../lib/queries';
import { useTerm } from '../lib/settings';
import type { Device } from '../lib/types';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { PickerField } from '../ui/picker';
import { DataTable } from '../ui/table';

const deviceName = (device: Device) => device.label ?? device.model ?? 'Celular sem nome';

const silent = (device: Device, days: number) =>
  device.status === 'ACTIVE' && !device.releasedAt && Date.now() - new Date(device.lastSeenAt ?? device.enrolledAt).getTime() >= days * 86_400_000;

type Phone = Device & { blockedAt: string | null; blockedBy: string | null; blockNote: string | null; attempts: number };
type Action = { kind: 'rename' | 'block' | 'unblock' | 'release'; device: Phone };
type Detail = Phone & {
  refusedEntries: { name: string | null; at: string; ip: string | null }[];
  sent: number;
  refused: number;
  users: { name: string; firstAt: string; lastAt: string }[];
  entries: { name: string | null; at: string; how: 'password' | 'code' }[];
  refusals: { at: string; code: string | null; type: string | null; eventType: string | null }[];
  /** Nulo = quem está vendo não administra. */
  addresses: { ip: string; firstAt: string; lastAt: string }[] | null;
  addressDays: number;
};

const statusBadge = (device: Device) => device.status === 'ACTIVE'
  ? device.releasedAt ? <Badge>Desligado da conta</Badge> : <Badge tone="ok">Liberado</Badge>
  : <Badge tone="warn">{device.status === 'BLOCKED' ? 'Bloqueado' : 'Desativado'}</Badge>;

export function DevicesPage() {
  const { can, hasRole } = useAuth();
  const query = useList<Phone[]>(['devices'], '/devices');
  const [params, setParams] = useSearchParams();
  const [action, setAction] = useState<Action | null>(null);
  const [marked, setMarked] = useState<string[]>([]);
  const [many, setMany] = useState<'BLOCKED' | 'ACTIVE' | null>(null);
  const quiet = useTerm('alerts.silentDeviceDays', 7);
  const manage = hasRole('ADMO') && can('devices.manage');
  const blockedTab = params.get('situacao') === 'BLOCKED';
  const releasedTab = params.get('situacao') === 'RELEASED';
  const signal = params.get('sinal') ?? '';
  const person = params.get('pessoa') ?? '';
  const opened = params.get('aparelho');

  const set = (key: string, value: string) => {
    // Marcado que sumiu do filtro não pode ser bloqueado sem ser visto.
    if (key !== 'aparelho') setMarked([]);
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  };

  return (
    <>
      <PageHead title="Aparelhos">Os celulares que registram no campo. Toque no nome para ver quem usa e o que foi enviado.</PageHead>
      <Card flush>
        <Loaded query={query}>{(all) => {
          const phones = all.filter((device) => device.kind !== 'WEB');
          if (phones.length === 0) {
            return (
              <Empty
                title="Nenhum celular ligado à fazenda"
                action={can('users.manage') ? <Link className="btn primary" to="/pessoas">Ir para Pessoas</Link> : undefined}
              >
                {can('users.manage')
                  ? 'Em Pessoas, gere o código do celular e digite no aparelho.'
                  : 'Peça ao administrador o código para ligar um celular.'}
              </Empty>
            );
          }
          const users = [...new Map(phones.filter((device) => device.userId).map((device) => [device.userId!, device.userName!]))]
            .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
          const tabOf = (device: Phone) => device.status !== 'ACTIVE' ? 'BLOCKED' : device.releasedAt ? 'RELEASED' : '';
          const tab = blockedTab ? 'BLOCKED' : releasedTab ? 'RELEASED' : '';
          const rows = phones.filter((device) =>
            tabOf(device) === tab &&
            (!signal || (device.status === 'ACTIVE' && silent(device, quiet) === (signal === 'sem'))) &&
            (!person || device.userId === person));
          const filtered = !!(signal || person);
          const blockedCount = phones.filter((device) => tabOf(device) === 'BLOCKED').length;
          const releasedCount = phones.filter((device) => tabOf(device) === 'RELEASED').length;
          const chosen = rows.filter((device) => marked.includes(device.id));
          const behind = phones.filter((device) => device.outdated);
          const clear = () => {
            setMarked([]);
            setParams(tab ? { situacao: tab } : {}, { replace: true });
          };
          const nameButton = (device: Device, text: string) => (
            <button type="button" className="linklike" onClick={() => set('aparelho', device.id)}>{text}</button>
          );
          return (
            <>
              <div className="tabs device-tabs" role="tablist" aria-label="Situação dos aparelhos">
                <button type="button" role="tab" aria-selected={!tab} onClick={() => set('situacao', '')}>Em uso ({number(phones.length - blockedCount - releasedCount)})</button>
                <button type="button" role="tab" aria-selected={blockedTab} onClick={() => set('situacao', 'BLOCKED')}>Bloqueados ({number(blockedCount)})</button>
                {(releasedCount > 0 || releasedTab) && (
                  <button type="button" role="tab" aria-selected={releasedTab} onClick={() => set('situacao', 'RELEASED')}>Desligados ({number(releasedCount)})</button>
                )}
              </div>
              {!blockedTab && behind.length > 0 && (
                <div className="device-behind">
                  <Notice tone="warn">
                    {plural(behind.length, 'celular está', 'celulares estão')} com o aplicativo antigo. A versão atual é {behind[0].currentVersion}: atualize {behind.length === 1 ? 'o aparelho marcado' : 'os aparelhos marcados'} na lista.
                  </Notice>
                </div>
              )}
              <div className="filters">
                {!tab && (
                  <PickerField
                    label="Sinal" value={signal} onChange={(value) => set('sinal', value)}
                    options={[
                      { value: '', label: 'Todos' }, { value: 'sem', label: `Sem sinal há ${plural(quiet, 'dia', 'dias')} ou mais` },
                      { value: 'com', label: 'Com sinal recente' },
                    ]}
                  />
                )}
                <PickerField
                  label="Quem usa" value={person} onChange={(value) => set('pessoa', value)}
                  options={[{ value: '', label: 'Todos' }, ...users.map(([id, name]) => ({ value: id, label: name }))]}
                />
                {filtered && rows.length > 0 && <Button onClick={clear}>Limpar filtros</Button>}
              </div>
              {manage && rows.length > 0 && (
                <div className="row device-bulk">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={chosen.length === rows.length}
                      onChange={(event) => setMarked(event.target.checked ? rows.map((device) => device.id) : [])}
                    />
                    Marcar {rows.length === 1 ? 'o aparelho' : `os ${number(rows.length)} aparelhos`}
                  </label>
                  {chosen.length > 0 && (
                    <>
                      {blockedTab
                        ? <Button small onClick={() => setMany('ACTIVE')}>Liberar {plural(chosen.length, 'marcado', 'marcados')}</Button>
                        : <Button small variant="danger" onClick={() => setMany('BLOCKED')}>Bloquear {plural(chosen.length, 'marcado', 'marcados')}</Button>}
                    </>
                  )}
                </div>
              )}
              {rows.length === 0 ? (filtered
                ? <Empty title="Nada com esses filtros" action={<Button onClick={clear}>Limpar filtros</Button>} />
                : <Empty title={blockedTab ? 'Nenhum celular bloqueado' : releasedTab ? 'Nenhum celular desligado' : 'Nenhum celular em uso'} />) : (
                <div>
                  <DataTable
                    rows={rows}
                    rowKey={(device) => device.id}
                    noun={['aparelho', 'aparelhos']}
                    onOpen={(device) => set('aparelho', device.id)}
                    columns={[
                      {
                        id: 'name',
                        label: 'Nome',
                        sort: deviceName,
                        render: (device) => (
                          <span className="row">
                            <strong>{nameButton(device, deviceName(device))}</strong>
                            {device.outdated && <Badge tone="warn">Atualizar o aplicativo</Badge>}
                          </span>
                        ),
                      },
                      {
                        id: 'user',
                        label: 'Quem usa',
                        sort: (device) => device.userName,
                        search: (device) => device.userName,
                        render: (device) => device.userName ? nameButton(device, device.userName) : '—',
                      },
                      ...(blockedTab ? [
                        {
                          id: 'blocked',
                          label: 'Bloqueado',
                          sort: (device: Phone) => device.blockedAt,
                          render: (device: Phone) => (
                            <span>{dateTime(device.blockedAt)} <span className="soft small">por {device.blockedBy ?? 'o sistema'}</span></span>
                          ),
                        },
                        {
                          id: 'attempts',
                          label: 'Tentativas depois',
                          sort: (device: Phone) => device.attempts,
                          render: (device: Phone) => device.attempts > 0
                            ? <Badge tone="warn">{plural(device.attempts, 'tentativa', 'tentativas')}</Badge>
                            : <span className="soft">Nenhuma</span>,
                        },
                      ] : [{
                        id: 'seen',
                        label: 'Último sinal',
                        sort: (device: Phone) => device.lastSeenAt,
                        render: (device: Phone) => (
                          <span className="row">
                            <span title={dateTime(device.lastSeenAt)}>{ago(device.lastSeenAt)}</span>
                            {silent(device, quiet) && <Badge tone="warn">Sem sinal há {plural(quiet, 'dia', 'dias')} ou mais</Badge>}
                          </span>
                        ),
                      }]),
                      ...(manage ? [{
                        id: 'actions',
                        label: 'Ações',
                        render: (device: Phone) => (
                          <div className="row">
                            <label className="check">
                              <input
                                type="checkbox"
                                checked={marked.includes(device.id)}
                                onChange={(event) => setMarked(event.target.checked ? [...marked, device.id] : marked.filter((id) => id !== device.id))}
                              />
                              Marcar
                            </label>
                            {device.status === 'ACTIVE'
                              ? <Button small onClick={() => setAction({ kind: 'block', device })}>Bloquear</Button>
                              : device.status === 'BLOCKED' && <Button small onClick={() => setAction({ kind: 'unblock', device })}>Liberar</Button>}
                          </div>
                        ),
                      }] : []),
                    ]}
                  />
                </div>
              )}
              {many && chosen.length > 0 && (
                <ManyDialog status={many} devices={chosen} onClose={(done) => { setMany(null); if (done) setMarked([]); }} />
              )}
            </>
          );
        }}</Loaded>
      </Card>
      {opened && !action && (
        <DetailDialog id={opened} manage={manage} quiet={quiet} onAction={setAction} onClose={() => set('aparelho', '')} />
      )}
      {action && <DeviceDialog {...action} onClose={() => setAction(null)} />}
    </>
  );
}

function ManyDialog({ status, devices, onClose }: { status: 'BLOCKED' | 'ACTIVE'; devices: Device[]; onClose: (done: boolean) => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [failed, setFailed] = useState<string[]>([]);
  const block = status === 'BLOCKED';
  const save = useMutation({
    mutationFn: () => send<{ data: { done: string[]; failed: string[] } }>('POST', '/devices/status', { ids: devices.map((item) => item.id), status }),
    onSuccess: ({ data }) => {
      void client.invalidateQueries({ queryKey: ['devices'] });
      void client.invalidateQueries({ queryKey: ['audit'] });
      if (data.failed.length) {
        setFailed(devices.filter((item) => data.failed.includes(item.id)).map(deviceName));
        return;
      }
      toast(block ? 'Aparelhos bloqueados.' : 'Aparelhos liberados.');
      onClose(true);
    },
  });
  const verb = block ? 'Bloquear' : 'Liberar';

  return (
    <Dialog
      title={`${verb} ${plural(devices.length, 'aparelho', 'aparelhos')}`}
      onClose={() => onClose(false)}
      footer={(
        <>
          <Button onClick={() => onClose(false)}>{failed.length ? 'Fechar' : 'Cancelar'}</Button>
          {!failed.length && (
            <Button variant={block ? 'danger' : 'primary'} busy={save.isPending} onClick={() => save.mutate()}>{verb} todos</Button>
          )}
        </>
      )}
    >
      <div className="stack">
        {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
        {failed.length > 0 && <Notice tone="warn">Não deu certo em: {failed.join(', ')}. Os outros já mudaram.</Notice>}
        <ul style={{ margin: 0, paddingLeft: 20 }}>
          {devices.map((item) => <li key={item.id}>{deviceName(item)}{item.userName && `, de ${item.userName}`}</li>)}
        </ul>
        <p>{block
          ? 'Eles param de funcionar na hora. O que só está neles fica parado até liberar.'
          : 'Eles voltam a funcionar e podem enviar o que ficou guardado. Libere só os que estão em mãos de confiança.'}</p>
      </div>
    </Dialog>
  );
}

function DetailDialog({ id, manage, quiet, onAction, onClose }: {
  id: string; manage: boolean; quiet: number; onAction: (action: Action) => void; onClose: () => void;
}) {
  const { user } = useAuth();
  // "Quem mexeu" é de quem vê a organização inteira.
  const reads = !(user as { propertyIds?: string[] | null }).propertyIds &&
    user.roles.some((role) => ['PROD', 'AUDI', 'ADMO', 'ADMP'].includes(role));
  const query = useList<Detail>(['devices', id], `/devices/${id}`);
  const device = query.data;

  return (
    <Dialog
      title={device ? deviceName(device) : 'Aparelho'}
      onClose={onClose}
      footer={(
        <>
          {device && reads && (
            <Link className="btn" to={`/auditoria?aparelho=${id}`}>Ver tudo deste aparelho</Link>
          )}
          {device && manage && <Button onClick={() => onAction({ kind: 'rename', device })}>Mudar nome</Button>}
          {device && manage && !device.releasedAt && <Button onClick={() => onAction({ kind: 'release', device })}>Desligar da conta</Button>}
          {device && manage && device.status === 'ACTIVE' && <Button variant="danger" onClick={() => onAction({ kind: 'block', device })}>Bloquear</Button>}
          {device && manage && device.status === 'BLOCKED' && <Button variant="primary" onClick={() => onAction({ kind: 'unblock', device })}>Liberar</Button>}
        </>
      )}
    >
      <Loaded query={query}>{(found) => (
        <div className="stack">
          {found.releasedAt && <p className="soft">Desligado da conta em {dateTime(found.releasedAt)}. Não conta no plano até alguém entrar de novo por ele.</p>}
          <div className="row">
            {statusBadge(found)}
            {silent(found, quiet) && <Badge tone="warn">Sem sinal há {plural(quiet, 'dia', 'dias')} ou mais</Badge>}
            {found.outdated && <Badge tone="warn">Atualizar o aplicativo: a atual é {found.currentVersion}</Badge>}
          </div>
          {found.status !== 'ACTIVE' && (
            <section className="device-blocked">
              <h3>Bloqueio</h3>
              <p>Desde {dateTime(found.blockedAt)}, por {found.blockedBy ?? 'o sistema'}.</p>
              {manage && <BlockNote device={found} />}
              <h3>Tentativas depois do bloqueio</h3>
              {found.refusedEntries.length === 0 ? <p className="soft">Ninguém tentou entrar por este celular.</p> : found.refusedEntries.map((item) => (
                <p key={item.at}>
                  {item.name ?? 'Alguém sem identificação'} <span className="soft small">{dateTime(item.at)}</span>
                  {item.ip && <> <span className="mono small break">{item.ip}</span></>}
                </p>
              ))}
            </section>
          )}
          <dl className="device-facts">
            <div><dt>Quem usa</dt><dd>{found.userName ?? 'Ninguém'}</dd></div>
            <div><dt>Modelo</dt><dd>{found.model ?? 'Não informado'}</dd></div>
            <div><dt>Versão do aplicativo</dt><dd>{found.appVersion ?? 'Ainda não enviou registro'}</dd></div>
            <div><dt>Ligado desde</dt><dd>{dateTime(found.enrolledAt)}</dd></div>
            <div><dt>Último sinal</dt><dd>{found.lastSeenAt ? dateTime(found.lastSeenAt) : 'Nunca'}</dd></div>
            <div><dt>Registros enviados</dt><dd>{number(found.sent)}</dd></div>
            <div><dt>Registros recusados</dt><dd>{number(found.refused)}</dd></div>
          </dl>
          <section>
            <h3>Quem já usou</h3>
            {found.users.length === 0 ? <p className="soft">Nada guardado ainda.</p> : found.users.map((item) => (
              <p key={item.name + item.firstAt}><strong>{item.name}</strong> <span className="soft small">de {date(item.firstAt)} a {date(item.lastAt)}</span></p>
            ))}
          </section>
          <section>
            <h3>Entradas</h3>
            {found.entries.length === 0 ? <p className="soft">Nenhuma entrada guardada.</p> : found.entries.map((item) => (
              <p key={item.at}>{item.name ?? 'Pessoa'} <span className="soft small">{dateTime(item.at)}, {item.how === 'code' ? 'com código' : 'com senha'}</span></p>
            ))}
          </section>
          {found.refusals.length > 0 && (
            <section>
              <h3>Últimos recusados</h3>
              {found.refusals.map((item) => (
                <p key={item.at + item.code}>
                  {EVENTS[item.eventType ?? ''] ?? 'Registro'}: {PROBLEMS[item.type ?? '']?.title ?? 'não passou nas regras'}{' '}
                  <span className="soft small">{dateTime(item.at)}</span>
                </p>
              ))}
            </section>
          )}
          {found.addresses && (
            <section>
              <h3>Endereço de rede (IP)</h3>
              {found.addresses.length === 0 ? <p className="soft">Nenhum guardado nos últimos {found.addressDays} dias.</p> : found.addresses.map((item, index) => (
                <p key={item.ip}>
                  <span className="mono break">{item.ip}</span>{' '}
                  <span className="soft small">{index === 0 ? 'o mais recente, ' : ''}de {date(item.firstAt)} a {date(item.lastAt)}</span>
                </p>
              ))}
              <p className="soft small">Só quem administra vê. Some {found.addressDays} dias depois do último uso.</p>
            </section>
          )}
        </div>
      )}</Loaded>
    </Dialog>
  );
}

/** O que o celular bloqueado mostra, além de dizer que foi bloqueado. */
function BlockNote({ device }: { device: Phone }) {
  const client = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState(device.blockNote ?? '');
  const save = useMutation({
    mutationFn: () => send('PATCH', `/devices/${device.id}`, { blockNote: note.trim() }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['devices'] });
      toast('Recado salvo.');
    },
  });

  return (
    <form className="device-note" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
      {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
      <Field label="Recado no celular" hint="Aparece depois de “Este celular foi bloqueado.” Em branco, pede para falar com quem cuida da fazenda.">
        <textarea rows={2} maxLength={160} value={note} placeholder="Ex.: Ligue para a Maria, (66) 99999-0000." onChange={(event) => setNote(event.target.value)} />
      </Field>
      {note.trim() !== (device.blockNote ?? '') && <Button type="submit" variant="primary" small busy={save.isPending}>Salvar recado</Button>}
    </form>
  );
}

function DeviceDialog({ kind, device, onClose }: Action & { onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(device.label ?? device.model ?? '');
  const [invalid, setInvalid] = useState('');
  const [note, setNote] = useState(device.blockNote ?? '');
  const save = useMutation({
    mutationFn: () => kind === 'release' ? send('POST', `/devices/${device.id}/release`) : send('PATCH', `/devices/${device.id}`,
      kind === 'rename' ? { label: name.trim() }
        : kind === 'block' ? { status: 'BLOCKED', blockNote: note.trim() } : { status: 'ACTIVE' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['devices'] });
      void client.invalidateQueries({ queryKey: ['audit'] });
      void client.invalidateQueries({ queryKey: ['people'] });
      toast(kind === 'release' ? 'Aparelho desligado da conta.' : kind === 'rename' ? 'Nome salvo.' : kind === 'block' ? 'Aparelho bloqueado.' : 'Aparelho liberado.');
      onClose();
    },
  });
  const verb = kind === 'release' ? 'Desligar da conta' : kind === 'rename' ? 'Salvar nome' : kind === 'block' ? 'Bloquear aparelho' : 'Liberar aparelho';

  return (
    <Dialog
      title={kind === 'rename' ? 'Mudar nome do aparelho' : `${verb}: ${deviceName(device)}`}
      onClose={onClose}
      onSubmit={() => {
        if (save.isPending) return;
        if (kind === 'rename' && !name.trim()) return setInvalid('Escreva um nome.');
        setInvalid('');
        save.mutate();
      }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant={kind === 'block' ? 'danger' : 'primary'} busy={save.isPending}>{verb}</Button>
        </>
      )}
    >
      <div className="form">
        {(invalid || save.error) && <Notice tone="warn">{invalid || messageOf(save.error)}</Notice>}
        {kind === 'rename' && (
          <Field label="Nome do aparelho" hint="Por exemplo, quem usa ou onde fica.">
            <input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          </Field>
        )}
        {kind === 'block' && (
          <>
            <p>Use quando o celular foi perdido ou roubado. Ele para de funcionar na hora.</p>
            <p>Os registros que já foram enviados continuam guardados.</p>
            <p>Os registros que só estão nesse celular ficam perdidos para a fazenda, a não ser que você libere o aparelho.</p>
            <p>O bloqueio vale para o telefone: reinstalar o aplicativo não libera.</p>
            <Field label="Recado no celular (se quiser)" hint="Com quem a pessoa deve falar.">
              <textarea rows={2} maxLength={160} value={note} onChange={(event) => setNote(event.target.value)} />
            </Field>
          </>
        )}
        {kind === 'release' && (
          <>
            <p>Use quando a pessoa não vai mais usar este celular. A vaga de celular do plano volta{device.userName ? ` se ${device.userName} não tiver outro ligado` : ''}.</p>
            <p>O aplicativo sai da conta na hora. {device.userName ?? 'A pessoa'} continua com o acesso e pode entrar de novo com um código ou a senha, se couber no plano.</p>
            <p>O que ainda não foi enviado fica guardado no celular e só sobe quando a mesma pessoa entrar nele de novo.</p>
            {device.status !== 'ACTIVE' && <p>O bloqueio continua: este telefone segue sem entrar.</p>}
          </>
        )}
        {kind === 'unblock' && <p>O celular volta a funcionar e pode enviar o que ficou guardado nele. Libere só se ele estiver em mãos de confiança.</p>}
      </div>
    </Dialog>
  );
}
