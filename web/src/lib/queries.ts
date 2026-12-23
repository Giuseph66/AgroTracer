import { useQuery } from '@tanstack/react-query';

import { get } from './api';
import { useAuth } from './auth';
import type { Animal, Conflict, Dashboard, Driver, FieldNotice, Paddock, Partner, Product, Property, Shipment, StoredDocument, Vehicle } from './types';

const data = <T>(path: string) => async () => (await get<{ data: T }>(path)).data;

export const useAnimals = (enabled = true) =>
  useQuery({ queryKey: ['animals'], queryFn: data<Animal[]>('/animals'), enabled });
export const useDashboard = () => useQuery({ queryKey: ['dashboard'], queryFn: data<Dashboard>('/dashboard') });
export const useShipments = (enabled = true) =>
  useQuery({ queryKey: ['shipments'], queryFn: data<Shipment[]>('/shipments'), enabled });
export const useConflicts = (enabled = true) =>
  useQuery({ queryKey: ['conflicts'], queryFn: data<Conflict[]>('/sync/conflicts'), enabled });
/** Aviso de água ou bicho doente não pode esperar a pessoa recarregar a página. */
export const useNotices = (status: 'open' | 'resolved', enabled = true) => useQuery({
  queryKey: ['notices', status],
  queryFn: data<FieldNotice[]>(`/notices?status=${status}`),
  enabled,
  refetchInterval: status === 'open' ? 60_000 : false,
});
/** Quantos pedidos de ajuda esperam a plataforma; o canal refaz quando muda. */
export const useHelpWaiting = (enabled: boolean) => useQuery({
  queryKey: ['platform', 'help', 'count'], queryFn: data<{ waiting: number }>('/platform/help-requests/count'), enabled,
});
export const useProperties = () => useQuery({ queryKey: ['properties'], queryFn: data<Property[]>('/properties') });
export const useProducts = (all = false) =>
  useQuery({ queryKey: ['products', all], queryFn: data<Product[]>(`/catalog/vet-products?active=${all ? 'all' : 'true'}`) });

/** Sem `all`, só os ativos: é o que se oferece num formulário. */
const registry = <T>(name: string) => (all = false, enabled = true) =>
  useQuery({ queryKey: [name, all], queryFn: data<T[]>(`/registry/${name}?active=${all ? 'all' : 'true'}`), enabled });
export const usePartners = registry<Partner>('partners');
export const useVehicles = registry<Vehicle>('vehicles');
export const useDrivers = registry<Driver>('drivers');
export function useDocuments() {
  const { sees } = useAuth();
  return useQuery({ queryKey: ['documents'], queryFn: data<StoredDocument[]>('/documents'), enabled: sees('DOCUMENTS') });
}

export function usePaddocks(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['paddocks', user.propertyId],
    queryFn: data<Paddock[]>(`/properties/${user.propertyId}/paddocks`),
    enabled,
  });
}

/** Consulta avulsa de uma lista `{ data }`. */
export function useList<T>(key: unknown[], path: string) {
  return useQuery({ queryKey: key, queryFn: data<T>(path) });
}
