/** Atendimento de um cliente, na ficha da plataforma. Só contagem, nunca o conteúdo. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Circle, Smartphone } from 'lucide-react';
import { useState } from 'react';

import { send } from '../lib/api';
import { date, dateTime, fileSize, number, plural } from '../lib/format';
import { useList } from '../lib/queries';
import type { ClientDetail } from '../lib/types';
import { Badge, Button, Card, Dialog, Field, Loaded, messageOf, Notice, useToast } from './kit';

export function ClientSetup({ client }: { client: ClientDetail }) {
  const done = client.setup.filter((step) => step.done).length;
  return (
    <Card
      title="Implantação"
      action={done === client.setup.length
        ? <Badge tone="ok">Completa</Badge>
        : <Badge tone="tag">{done} de {client.setup.length}</Badge>}
    >
      <ul className="client-steps">
        {client.setup.map((step) => (
          <li key={step.key} data-done={step.done || undefined}>
            {step.done ? <CircleCheck size={20} aria-hidden /> : <Circle size={20} aria-hidden />}
            <span>{step.label}</span>
            <span className="soft small">{step.done ? 'Feito' : 'Falta'}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ClientHealth({ client }: { client: ClientDetail }) {
  const { health } = client;
  return (
    <Card title="Saúde">
      <dl className="client-health">
        <div data-warn={health.idlePhones > 0 || undefined}>
          <dt>Celulares parados</dt>
          <dd>{number(health.idlePhones)} de {number(health.phones)}</dd>
          <p className="soft small">Sem dar sinal há {plural(health.silentDays, 'dia', 'dias')} ou mais.</p>
        </div>
        <div data-warn={health.openRefusals > 0 || undefined}>
          <dt>Registros recusados</dt>
          <dd>{number(health.openRefusals)}</dd>
          <p className="soft small">Do celular, ainda sem resolver.</p>
        </div>
        <div data-warn={health.outdatedPhones > 0 || undefined}>
          <dt>Aplicativo antigo</dt>
          <dd>{plural(health.outdatedPhones, 'celular', 'celulares')}</dd>
          <p className="soft small">Atrás da versão marcada como atual.</p>
        </div>
        <div>
          <dt>Espaço em documentos</dt>
          <dd>{fileSize(health.storageBytes)}</dd>
          <p className="soft small">Arquivos guardados pelo cliente.</p>
        </div>
        <div>
          <dt>Último registro</dt>
          <dd>{dateTime(client.lastRecordAt)}</dd>
          <p className="soft small">Quando a última anotação chegou.</p>
        </div>
      </dl>
    </Card>
  );
}

type Release = {
  current: { version: string; setAt: string; setBy: string } | null;
  versions: { version: string | null; phones: number; outdated: boolean }[];
};

/** A versão que vale hoje e quantos celulares de clientes estão em cada uma. */
export function AppRelease() {
  const query = useList<Release>(['platform', 'release'], '/platform/release');
  const [marking, setMarking] = useState(false);
  return (
    <div className="client-release">
      <Card title="Versão do aplicativo" action={<Button small icon={Smartphone} onClick={() => setMarking(true)}>Marcar versão atual</Button>}>
        <Loaded query={query}>{({ current, versions }) => (
          <div className="stack">
            <p>{current
              ? <>A atual é <strong className="mono">{current.version}</strong>, marcada em {date(current.setAt)} por {current.setBy}.</>
              : 'Nenhuma versão marcada: ninguém aparece como atrasado.'}</p>
            {versions.length === 0 ? <p className="soft small">Nenhum celular de cliente ligado ainda.</p> : (
              <ul className="client-versions">
                {versions.map((item) => (
                  <li key={item.version ?? 'nenhuma'}>
                    <span className={item.version ? 'mono' : undefined}>{item.version ?? 'Ainda não enviou registro'}</span>
                    <strong>{plural(item.phones, 'celular', 'celulares')}</strong>
                    {item.outdated && <Badge tone="warn">Antiga</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        </Loaded>
      </Card>
      {marking && <MarkRelease onClose={() => setMarking(false)} />}
    </div>
  );
}

function MarkRelease({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const [version, setVersion] = useState('');
  const save = useMutation({
    mutationFn: () => send('PUT', '/platform/release', { version }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['platform'] });
      toast('Versão marcada');
      onClose();
    },
  });
  return (
    <Dialog
      title="Marcar versão atual"
      onClose={onClose}
      onSubmit={() => { if (!save.isPending) save.mutate(); }}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" busy={save.isPending}>Marcar versão</Button>
      </>}
    >
      <div className="form">
        {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
        <Field label="Número da versão" hint="Como o aplicativo mostra, por exemplo 1.4.0">
          <input required inputMode="decimal" maxLength={19} value={version} onChange={(event) => setVersion(event.target.value)} />
        </Field>
        <Notice>Quem estiver em versão menor aparece em Aparelhos para atualizar. Nada é bloqueado.</Notice>
      </div>
    </Dialog>
  );
}
