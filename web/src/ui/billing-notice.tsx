/** Aviso antes do vencimento, para quem responde pela conta. Não bloqueia nada. */
import { useQuery } from '@tanstack/react-query';

import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date } from '../lib/format';
import { paymentText } from './client-service';
import { Notice } from './kit';

type Due = { dueOn: string; days: number; state: 'DUE_SOON' | 'OVERDUE' };

export function BillingNotice() {
  const { hasRole } = useAuth();
  const answers = hasRole('PROD', 'ADMO');
  const query = useQuery({
    queryKey: ['billing'],
    queryFn: async () => (await get<{ data: Due | null }>('/billing/notice')).data,
    enabled: answers,
    refetchInterval: 60 * 60_000,
  });
  const due = answers ? query.data : null;
  if (!due) return null;
  return (
    <div className="billing-notice">
      <Notice tone="warn">
        {paymentText(due.state, due.days)} (vencimento em {date(due.dueOn)}). Fale com quem vende o sistema.
      </Notice>
    </div>
  );
}
