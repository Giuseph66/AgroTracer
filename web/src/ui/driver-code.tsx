/** Atalho das Viagens: gera o código de entrada do motorista sem passar por Pessoas nem Frota. */
import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useDrivers } from '../lib/queries';
import { inSupport } from '../lib/support';
import { useDriverAccess, type DriverPerson } from './driver-link';
import { Button, Dialog, Empty, Field, Loaded } from './kit';

/** Quem pode dar o código. O suporte não gera: entraria como o motorista. */
export function useGivesCode() {
  const { user, can } = useAuth();
  return can('users.manage') && !inSupport(user);
}

const usePeople = () => useQuery({
  queryKey: ['people'],
  queryFn: async () => (await get<{ data: DriverPerson[] }>('/admin/users')).data,
});

/** No cartão da viagem: o código sai para o motorista dela. */
export function TripDriverCode({ driver, linked }: { driver: { id: string; name: string; phone: string | null }; linked: boolean }) {
  const people = usePeople();
  const { give, dialogs } = useDriverAccess(people.data);
  return (
    <>
      <Button icon={KeyRound} disabled={!people.data} onClick={() => give(driver, linked)}>Gerar código do motorista</Button>
      {dialogs}
    </>
  );
}

/** No alto da página: escolhe qualquer motorista da frota, com ou sem viagem. */
export function AnyDriverCode() {
  const people = usePeople();
  const { give, dialogs } = useDriverAccess(people.data);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button icon={KeyRound} disabled={!people.data} onClick={() => setOpen(true)}>Código para motorista</Button>
      {open && (
        <PickDriver
          onClose={() => setOpen(false)}
          onPick={(driver, linked) => { setOpen(false); give(driver, linked); }}
        />
      )}
      {dialogs}
    </>
  );
}

function PickDriver({ onClose, onPick }: {
  onClose: () => void;
  onPick: (driver: { id: string; name: string; phone: string | null }, linked: boolean) => void;
}) {
  const drivers = useDrivers();
  const [id, setId] = useState('');
  const chosen = drivers.data?.find((driver) => driver.id === id) as { id: string; name: string; phone: string | null; userId?: string | null } | undefined;
  return (
    <Dialog
      title="Código para motorista"
      onClose={onClose}
      onSubmit={() => { if (chosen) onPick(chosen, !!chosen.userId); }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" icon={KeyRound} disabled={!chosen}>Gerar código</Button>
        </>
      )}
    >
      <Loaded query={drivers}>{(list) => list.length === 0
        ? <Empty title="Nenhum motorista na frota" action={<Link className="btn" to="/frota?aba=motoristas">Cadastrar motorista</Link>} />
        : (
          <Field label="Motorista" hint="Ele digita o código no aplicativo e o celular passa a mostrar a viagem.">
            <select value={id} onChange={(event) => setId(event.target.value)}>
              <option value="">Escolha</option>
              {list.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
            </select>
          </Field>
        )}</Loaded>
    </Dialog>
  );
}
