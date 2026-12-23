/** Faixa do que a plataforma comunicou; fica até a pessoa fechar. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone } from 'lucide-react';

import { get, send } from '../lib/api';
import { Button, messageOf } from './kit';
import './announcements.css';

type Announcement = { id: string; title: string; body: string };

export function Announcements() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['announcements'],
    queryFn: async () => (await get<{ data: Announcement[] }>('/announcements')).data,
    refetchInterval: 5 * 60_000,
  });
  const dismiss = useMutation({
    mutationFn: (id: string) => send('POST', `/announcements/${id}/dismiss`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['announcements'] }),
  });
  // Sem rede ou com erro não há o que mostrar: comunicado não trava a tela.
  if (!query.data?.length) return null;
  return (
    <div className="announcements">
      {query.data.map((item) => (
        <section key={item.id} className="announcement" aria-label={`Comunicado: ${item.title}`}>
          <Megaphone size={22} aria-hidden />
          <div>
            <strong>{item.title}</strong>
            <p>{item.body}</p>
            {dismiss.isError && dismiss.variables === item.id && <p role="alert">{messageOf(dismiss.error)}</p>}
          </div>
          <Button small busy={dismiss.isPending && dismiss.variables === item.id} onClick={() => dismiss.mutate(item.id)}>Fechar</Button>
        </section>
      ))}
    </div>
  );
}
