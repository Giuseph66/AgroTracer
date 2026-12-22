import './shipments.css';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useShipments } from '../lib/queries';
import type { Shipment, ShipmentDetail } from '../lib/types';
import { uuidv7 } from '../lib/uuid';
import { Button, Loaded, messageOf, Notice, PageHead } from '../ui/kit';
import { ShipmentPage } from './shipments/folder';
import { ShipmentList, type ListTab } from './shipments/list';

export { statusTone } from './shipments/parts';
export { CheckpointForm } from './shipments/trip';

const TABS: Record<string, ListTab> = { preparo: 'draft', viagem: 'open', encerrados: 'history' };

export function ShipmentsPage() {
  const [params, setParams] = useSearchParams();
  const shipmentId = params.get('pasta');
  if (shipmentId) return <ShipmentPage key={shipmentId} shipmentId={shipmentId} />;
  const tab = TABS[params.get('aba') ?? ''] ?? null;
  return (
    <Board
      tab={tab}
      onTab={(next) => setParams({ aba: Object.keys(TABS).find((name) => TABS[name] === next)! }, { replace: true })}
      onOpen={(id) => setParams({ pasta: id })}
    />
  );
}

/** Pasta aberta e ainda sem nada dentro: serve para o próximo embarque. */
const blank = (shipment: Shipment) => shipment.status === 'DRAFT' && shipment.animalCount === 0 && !shipment.destinationName
  && !shipment.purpose && !shipment.vehiclePlate && !shipment.driverId && !shipment.carrierPartnerId && !shipment.routeNote
  && !shipment.expectedArrival && shipment.steps.every((step) => !step.done);

function Board({ tab, onTab, onOpen }: { tab: ListTab | null; onTab: (tab: ListTab) => void; onOpen: (id: string) => void }) {
  const { user, canRecord } = useAuth();
  const query = useShipments();
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: async () => {
      const unused = query.data?.find((shipment) => shipment.originPropertyId === user.propertyId && blank(shipment));
      if (unused) return unused.shipmentId;
      const { data } = await send<{ data: ShipmentDetail }>('POST', '/shipments/drafts', { id: uuidv7() });
      client.setQueryData(['shipments', data.shipmentId], data);
      void client.invalidateQueries({ queryKey: ['shipments'], exact: true });
      return data.shipmentId;
    },
    onSuccess: onOpen,
  });

  return (
    <>
      <PageHead
        title="Embarques"
        actions={canRecord('SHIPMENT_DISPATCHED') && (
          <Button variant="primary" icon={Plus} data-guia="embarque-novo" busy={create.isPending} onClick={() => create.mutate()}>Montar embarque</Button>
        )}
      >
        Monte a pasta de cada embarque, acompanhe quem está na estrada e veja o que já chegou.
      </PageHead>
      {create.error && <div className="folder-refused"><Notice tone="warn">{messageOf(create.error)}</Notice></div>}
      <Loaded query={query}>{(shipments) => <ShipmentList shipments={shipments} tab={tab} onTab={onTab} onOpen={onOpen} />}</Loaded>
    </>
  );
}
