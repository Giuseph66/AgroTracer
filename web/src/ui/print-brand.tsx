/** Cabeçalho que só existe no papel: logotipo e nome do cliente. */
import { useQuery } from '@tanstack/react-query';

import { get } from '../lib/api';

export const useBrand = () => useQuery({
  queryKey: ['logo'],
  queryFn: async () => (await get<{ data: { name: string; logo: string | null } }>('/organization/logo')).data,
  staleTime: 5 * 60_000,
});

export function PrintBrand() {
  const { data } = useBrand();
  if (!data) return null;
  return (
    <div className="print-brand">
      {data.logo && <img src={data.logo} alt="" />}
      <strong>{data.name}</strong>
    </div>
  );
}
