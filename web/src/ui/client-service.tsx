/** Atendimento de um cliente, na ficha da plataforma. Só contagem, nunca o conteúdo. */
import { CircleCheck, Circle } from 'lucide-react';

import { dateTime, fileSize, number, plural } from '../lib/format';
import type { ClientDetail } from '../lib/types';
import { Badge, Card } from './kit';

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
