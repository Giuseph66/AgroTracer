import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { get } from '../../lib/api';
import { NONE } from '../../lib/format';
import type { Shipment, ShipmentDetail } from '../../lib/types';
import { Button, Field, Loaded, Notice } from '../../ui/kit';

export type Destination = { id: string; name: string; municipality: string | null; uf: string | null };
export type FolderAnimal = ShipmentDetail['animals'][number];

export const statusTone = (status: Shipment['status']) =>
  status === 'DISPATCHED' ? 'info' : status === 'RECEIVED' ? 'ok' : status === 'RECEIVED_WITH_DISCREPANCY' ? 'warn' : 'plain';

export const route = (shipment: { originName: string; destinationName: string | null }) =>
  `${shipment.originName} → ${shipment.destinationName ?? NONE}`;

/** Enter em campo de busca (ou leitor de chip) não pode enviar o formulário. */
export function holdEnter(event: KeyboardEvent) {
  if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') event.preventDefault();
}

export function Info({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="soft small">{title}</div>
      <div>{children}</div>
    </div>
  );
}

export function AnimalName({ animal }: { animal: Pick<FolderAnimal, 'visualTagNumber' | 'rfidCode'> }) {
  return (
    <span className="break" style={{ flex: 1, minWidth: 0 }}>
      {animal.visualTagNumber ? `Brinco ${animal.visualTagNumber}` : 'Sem brinco'}
      {animal.rfidCode && <span className="mono soft small" style={{ display: 'block' }}>{animal.rfidCode}</span>}
    </span>
  );
}

/** Procura a fazenda de destino. A escolhida é mostrada por quem chama. */
export function FarmSearch({ onChoose }: { onChoose: (farm: Destination) => void }) {
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const enabled = term.length >= 2;
  const query = useQuery({
    queryKey: ['property-search', term],
    enabled,
    queryFn: async () => (await get<{ data: Destination[] }>(`/properties/search?q=${encodeURIComponent(term)}`)).data,
  });
  const place = (item: Destination) => [item.municipality, item.uf].filter(Boolean).join('/') || NONE;

  return (
    <div className="stack" style={{ gap: 8 }}>
      <Field label="Procurar a fazenda" hint="Fazenda sua: parte do nome ou da cidade. De outro dono: o código oficial inteiro.">
        <span style={{ position: 'relative', display: 'block' }}>
          <Search size={18} aria-hidden style={{ position: 'absolute', left: 12, top: '50%', translate: '0 -50%', color: 'var(--ink-soft)' }} />
          <input style={{ paddingLeft: 38 }} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={holdEnter} />
        </span>
      </Field>
      {enabled && (
        <Loaded query={query}>
          {(found) => found.length === 0
            ? (
              <Notice>
                Nenhuma propriedade encontrada. Fazenda de outro dono só aparece com o código oficial inteiro: peça a quem vai receber.{' '}
                <Link to="/propriedades">Ver propriedades</Link>
              </Notice>
            )
            : (
              <div style={{ maxHeight: 200, overflowY: 'auto' }}>
                {found.map((item) => (
                  <div key={item.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line)' }}>
                    <span className="break" style={{ flex: 1, minWidth: 0 }}>{item.name}<span className="soft small" style={{ display: 'block' }}>{place(item)}</span></span>
                    <Button small aria-label={`Escolher ${item.name}`} onClick={() => onChoose(item)}>Escolher</Button>
                  </div>
                ))}
              </div>
            )}
        </Loaded>
      )}
    </div>
  );
}
