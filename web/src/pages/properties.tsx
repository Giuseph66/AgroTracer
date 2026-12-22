import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { NONE, number } from '../lib/format';
import { useProperties } from '../lib/queries';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';

const STATES = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

export function PropertiesPage() {
  const { user, hasRole, chooseProperty } = useAuth();
  const query = useProperties();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHead
        title="Propriedades"
        actions={hasRole('PROD', 'ADMO') && (
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Cadastrar propriedade</Button>
        )}
      >
        As fazendas da sua organização. Abra uma para ver o rebanho dela.
      </PageHead>
      <Card flush>
        <Loaded query={query}>
          {(properties) => properties.length === 0
            ? <Empty title="Nenhuma propriedade cadastrada">O produtor ou o administrador pode cadastrar a primeira.</Empty>
            : (
              <DataTable
                rows={properties}
                rowKey={(property) => property.id}
                noun={['propriedade', 'propriedades']}
                columns={[
                  {
                    id: 'name',
                    label: 'Nome',
                    sort: (property) => property.name,
                    render: (property) => <strong>{property.name}</strong>,
                  },
                  {
                    id: 'place',
                    label: 'Município/UF',
                    sort: (property) => property.municipality,
                    render: (property) => [property.municipality, property.uf].filter(Boolean).join('/') || NONE,
                  },
                  { id: 'registration', label: 'Inscrição estadual', render: (property) => <span className="mono">{property.stateRegistration || NONE}</span> },
                  { id: 'code', label: 'Código oficial', render: (property) => <span className="mono">{property.officialPropertyCode || NONE}</span> },
                  { id: 'animals', label: 'Animais', numeric: true, sort: (property) => property.animalCount, render: (property) => number(property.animalCount) },
                  {
                    id: 'focus',
                    label: 'Em uso',
                    render: (property) => property.id === user.propertyId
                      ? <Badge tone="ok">Aberta agora</Badge>
                      : <Button small aria-label={`Abrir ${property.name}`} onClick={() => chooseProperty(property.id)}>Abrir</Button>,
                  },
                ]}
              />
            )}
        </Loaded>
      </Card>
      {creating && <PropertyDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function PropertyDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ name: '', municipality: '', uf: '', stateRegistration: '', officialPropertyCode: '' });
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));
  const create = useMutation({
    mutationFn: () => send('POST', '/properties', {
      name: form.name.trim(),
      municipality: form.municipality.trim(),
      uf: form.uf,
      stateRegistration: form.stateRegistration.trim() || undefined,
      officialPropertyCode: form.officialPropertyCode.trim() || undefined,
    }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['properties'] });
      toast('Propriedade cadastrada');
      onClose();
    },
  });
  return (
    <Dialog
      title="Cadastrar propriedade"
      onClose={onClose}
      onSubmit={() => { if (!create.isPending) create.mutate(); }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>Cadastrar propriedade</Button>
        </>
      )}
    >
      <div className="form">
        {create.error && <Notice tone="warn">{messageOf(create.error)}</Notice>}
        <Field label="Nome">
          <input required minLength={2} maxLength={120} value={form.name} onChange={set('name')} />
        </Field>
        <div className="form-row">
          <Field label="Município">
            <input required minLength={2} maxLength={80} value={form.municipality} onChange={set('municipality')} />
          </Field>
          <Field label="UF">
            <select required value={form.uf} onChange={set('uf')}>
              <option value="">Escolha</option>
              {STATES.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
            </select>
          </Field>
        </div>
        <div className="form-row">
          <Field label="Inscrição estadual" hint="Se tiver">
            <input className="mono" maxLength={30} value={form.stateRegistration} onChange={set('stateRegistration')} />
          </Field>
          <Field label="Código oficial" hint="Se tiver">
            <input className="mono" maxLength={30} value={form.officialPropertyCode} onChange={set('officialPropertyCode')} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}
