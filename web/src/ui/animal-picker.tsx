import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';

import { kg } from '../lib/format';
import type { Animal, Paddock } from '../lib/types';
import { Button, EarTag } from './kit';

/** Escolha de um ou vários animais por brinco, com atalho por pasto. */
export function AnimalPicker({ animals, paddocks, selected, onChange }: {
  animals: Animal[];
  paddocks: Paddock[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [query, setQuery] = useState('');
  const [paddockId, setPaddockId] = useState('');
  const names = useMemo(() => new Map(paddocks.map((paddock) => [paddock.id, paddock.name])), [paddocks]);
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return animals.filter((animal) =>
      (!paddockId || animal.paddockId === paddockId) &&
      (!term || [animal.visualTagNumber, animal.rfidCode, animal.secondaryRfidCode, animal.officialAnimalId, animal.herdLot]
        .some((value) => value?.toLowerCase().includes(term))));
  }, [animals, paddockId, query]);
  const allOn = visible.length > 0 && visible.every((animal) => selected.has(animal.animalId));

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange(next);
  };

  return (
    <div className="field">
      <span>Animais ({selected.size} {selected.size === 1 ? 'escolhido' : 'escolhidos'})</span>
      <div className="form-row animal-search">
        <div className="search" style={{ margin: 0, width: '100%' }}>
          <Search size={18} aria-hidden />
          <input aria-label="Procurar animal" placeholder="Brinco, lote ou chip" value={query} onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
        </div>
        <select aria-label="Filtrar por pasto" value={paddockId} onChange={(event) => setPaddockId(event.target.value)}>
          <option value="">Todos os pastos</option>
          {paddocks.map((paddock) => <option key={paddock.id} value={paddock.id}>{paddock.name}</option>)}
        </select>
      </div>
      <div style={{ maxHeight: 250, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 10, background: 'var(--field)' }}>
        {visible.length === 0 && <p className="soft" style={{ padding: 16 }}>Nenhum animal com esse filtro.</p>}
        {visible.map((animal) => (
          <label key={animal.animalId} className="check" style={{ padding: '7px 12px', alignItems: 'center', borderBottom: '1px solid var(--line)' }}>
            <input type="checkbox" checked={selected.has(animal.animalId)} onChange={(event) => toggle([animal.animalId], event.target.checked)} />
            <EarTag number={animal.visualTagNumber} size={34} />
            <div>
              {animal.sex === 'F' ? 'Fêmea' : 'Macho'}, {kg(animal.lastWeightKg)}
              <small>{animal.paddockId ? names.get(animal.paddockId) ?? 'Outro pasto' : 'Sem pasto'}</small>
            </div>
          </label>
        ))}
      </div>
      <div className="row">
        <Button small disabled={visible.length === 0} onClick={() => toggle(visible.map((animal) => animal.animalId), !allOn)}>
          {allOn ? 'Desmarcar estes' : `Marcar estes ${visible.length}`}
        </Button>
      </div>
    </div>
  );
}
