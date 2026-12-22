import { useQuery } from '@tanstack/react-query';

import { get } from './api';
import { useAuth } from './auth';
import type { Animal, Conflict, Dashboard, Paddock, Product, Property, Shipment } from './types';

const data = <T>(path: string) => async () => (await get<{ data: T }>(path)).data;

export const useAnimals = () => useQuery({ queryKey: ['animals'], queryFn: data<Animal[]>('/animals') });
export const useDashboard = () => useQuery({ queryKey: ['dashboard'], queryFn: data<Dashboard>('/dashboard') });
export const useShipments = () => useQuery({ queryKey: ['shipments'], queryFn: data<Shipment[]>('/shipments') });
export const useConflicts = () => useQuery({ queryKey: ['conflicts'], queryFn: data<Conflict[]>('/sync/conflicts') });
export const useProperties = () => useQuery({ queryKey: ['properties'], queryFn: data<Property[]>('/properties') });
export const useProducts = (all = false) =>
  useQuery({ queryKey: ['products', all], queryFn: data<Product[]>(`/catalog/vet-products?active=${all ? 'all' : 'true'}`) });

export function usePaddocks() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['paddocks', user.propertyId],
    queryFn: data<Paddock[]>(`/properties/${user.propertyId}/paddocks`),
  });
}

/** Consulta avulsa de uma lista `{ data }`. */
export function useList<T>(key: unknown[], path: string) {
  return useQuery({ queryKey: key, queryFn: data<T>(path) });
}
