import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { get, send } from './api';
import type { Inbox, Notification, Status } from './inbox';

const KEY = ['alerts', 'inbox'];

export const useInbox = (enabled = true) => useQuery({
  queryKey: KEY,
  queryFn: async () => (await get<{ data: Inbox }>('/alerts/inbox')).data,
  enabled,
});

export type Mark = { action: 'seen' | 'done' | 'snooze' | 'reopen'; days?: number; items: Notification[] };

const AFTER: Record<Mark['action'], Status> = { seen: 'SEEN', done: 'DONE', snooze: 'SNOOZED', reopen: 'SEEN' };

/** Aparece na hora; se o servidor recusar, volta ao que estava. */
export function useMark() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ action, days, items }: Mark) => send('POST', '/alerts/inbox', {
      action, ...(days && { days }),
      entries: items.map(({ key, farmId }) => ({ key, ...(farmId && { farmId }) })),
    }),
    onMutate: async ({ action, items }) => {
      await client.cancelQueries({ queryKey: KEY });
      const changed = new Set(items);
      client.setQueryData<Inbox>(KEY, (current) => current && {
        ...current, items: current.items.map((item) => changed.has(item) ? { ...item, status: AFTER[action] } : item),
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
}
