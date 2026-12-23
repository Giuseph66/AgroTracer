/** Atendimento de um cliente, na ficha da plataforma. Só contagem, nunca o conteúdo. */
import { CircleCheck, Circle } from 'lucide-react';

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
