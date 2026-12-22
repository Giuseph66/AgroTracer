import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, dateTime, number, plural } from '../lib/format';
import { useList } from '../lib/queries';
import { useTerm } from '../lib/settings';
import type { Device } from '../lib/types';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';

const deviceName = (device: Device) => device.label ?? device.model ?? 'Celular sem nome';

const silent = (device: Device, days: number) =>
  device.status === 'ACTIVE' && Date.now() - new Date(device.lastSeenAt ?? device.enrolledAt).getTime() >= days * 86_400_000;

type Action = { kind: 'rename' | 'block' | 'unblock'; device: Device };

export function DevicesPage() {
  const { can, hasRole } = useAuth();
  const query = useList<Device[]>(['devices'], '/devices');
  const [action, setAction] = useState<Action | null>(null);
  const quiet = useTerm('alerts.silentDeviceDays', 7);
  const manage = hasRole('ADMO') && can('devices.manage');

  return (
    <>
      <PageHead title="Aparelhos">Os celulares que registram no campo e quando cada um deu sinal.</PageHead>
      <Card flush>
        <Loaded query={query}>{(all) => {
          const rows = all.filter((device) => device.kind !== 'WEB');
          if (rows.length === 0) {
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
          return (
            <DataTable
              rows={rows}
              rowKey={(device) => device.id}
              noun={['aparelho', 'aparelhos']}
              columns={[
                { id: 'name', label: 'Nome', sort: deviceName, render: (device) => <strong>{deviceName(device)}</strong> },
                { id: 'user', label: 'Quem usa', sort: (device) => device.userName, render: (device) => device.userName ?? '—' },
                {
                  id: 'seen',
                  label: 'Último sinal',
                  sort: (device) => device.lastSeenAt,
                  render: (device) => (
                    <span className="row">
                      <span title={dateTime(device.lastSeenAt)}>{ago(device.lastSeenAt)}</span>
                      {silent(device, quiet) && <Badge tone="warn">Sem sinal há {plural(quiet, 'dia', 'dias')} ou mais</Badge>}
                    </span>
                  ),
                },
                { id: 'sent', label: 'Registros enviados', numeric: true, sort: (device) => device.lastSequence, render: (device) => number(device.lastSequence) },
                {
                  id: 'status',
                  label: 'Situação',
                  sort: (device) => device.status,
                  render: (device) => device.status === 'ACTIVE'
                    ? <Badge tone="ok">Liberado</Badge>
                    : <Badge tone="warn">{device.status === 'BLOCKED' ? 'Bloqueado' : 'Desativado'}</Badge>,
                },
                ...(manage ? [{
                  id: 'actions',
                  label: 'Ações',
                  render: (device: Device) => (
                    <div className="row">
                      <Button small onClick={() => setAction({ kind: 'rename', device })}>Mudar nome</Button>
                      {device.status === 'ACTIVE' && <Button small onClick={() => setAction({ kind: 'block', device })}>Bloquear aparelho</Button>}
                      {device.status === 'BLOCKED' && <Button small onClick={() => setAction({ kind: 'unblock', device })}>Liberar aparelho</Button>}
                    </div>
                  ),
                }] : []),
              ]}
            />
          );
        }}</Loaded>
      </Card>
      {action && <DeviceDialog {...action} onClose={() => setAction(null)} />}
    </>
  );
}

function DeviceDialog({ kind, device, onClose }: Action & { onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(device.label ?? device.model ?? '');
  const [invalid, setInvalid] = useState('');
  const save = useMutation({
    mutationFn: () => send('PATCH', `/devices/${device.id}`,
      kind === 'rename' ? { label: name.trim() } : { status: kind === 'block' ? 'BLOCKED' : 'ACTIVE' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['devices'] });
      void client.invalidateQueries({ queryKey: ['audit'] });
      toast(kind === 'rename' ? 'Nome salvo.' : kind === 'block' ? 'Aparelho bloqueado.' : 'Aparelho liberado.');
      onClose();
    },
  });
  const verb = kind === 'rename' ? 'Salvar nome' : kind === 'block' ? 'Bloquear aparelho' : 'Liberar aparelho';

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
          </>
        )}
        {kind === 'unblock' && <p>O celular volta a funcionar e pode enviar o que ficou guardado nele. Libere só se ele estiver em mãos de confiança.</p>}
      </div>
    </Dialog>
  );
}
