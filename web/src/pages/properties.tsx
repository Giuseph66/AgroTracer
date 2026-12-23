import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LocateFixed, Plus } from 'lucide-react';
import { useState } from 'react';

import { get, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, NONE, number } from '../lib/format';
import { REQUEST_STATUS, requestText, type FarmRequest } from '../lib/plan';
import { useProperties } from '../lib/queries';
import { inSupport } from '../lib/support';
import type { Property } from '../lib/types';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { AttachedDocuments } from '../ui/documents';
import { DataTable } from '../ui/table';

const STATES = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

export function PropertiesPage() {
  const { user, hasRole, chooseProperty } = useAuth();
  const query = useProperties();
  // 'new' cadastra; uma fazenda abre a mesma janela para editar.
  const [editing, setEditing] = useState<Property | 'new' | null>(null);
  const canEdit = hasRole('PROD', 'ADMO');
  // Fazenda nova se pede; só quem alcança todas pede, e o suporte cadastra direto.
  const canAsk = canEdit && !user.propertyIds;
  const open = query.data?.find((property) => property.id === user.propertyId);
  return (
    <>
      <PageHead
        title="Propriedades"
        actions={canAsk && (
          <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>{inSupport(user) ? 'Cadastrar propriedade' : 'Pedir fazenda nova'}</Button>
        )}
      >
        As fazendas da sua organização. Abra uma para ver o rebanho dela.
      </PageHead>
      <div className="stack">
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
                    render: (property) => (
                      <>
                        <strong>{property.name}</strong>
                        {!property.active && <> <Badge>Desativada</Badge></>}
                      </>
                    ),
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
                      : property.active
                        ? <Button small aria-label={`Abrir ${property.name}`} onClick={() => chooseProperty(property.id)}>Abrir</Button>
                        : NONE,
                  },
                  ...(canEdit ? [{
                    id: 'edit',
                    label: '',
                    render: (property: Property) => <Button small aria-label={`Editar ${property.name}`} onClick={() => setEditing(property)}>Editar</Button>,
                  }] : []),
                ]}
              />
            )}
        </Loaded>
      </Card>
      {canAsk && <Requests />}
      {open && (
        <AttachedDocuments subjectType="PROPERTY" subjectId={open.id} title={`Documentos de ${open.name}`} />
      )}
      </div>
      {editing && (
        <PropertyDialog
          property={editing === 'new' ? null : editing}
          others={query.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** Pedidos desta conta: esperando, autorizada ou recusada, e por quê. */
function Requests() {
  const query = useQuery({
    queryKey: ['property-requests'],
    queryFn: async () => (await get<{ data: FarmRequest[] }>('/properties/requests')).data,
  });
  if (!query.data?.length) return query.error ? <Notice tone="warn">{messageOf(query.error)}</Notice> : null;
  return (
    <Card title="Seus pedidos" flush>
      <DataTable
        rows={query.data}
        rowKey={(row) => row.id}
        noun={['pedido', 'pedidos']}
        columns={[
          { id: 'what', label: 'Pedido', wide: true, search: requestText, render: requestText },
          { id: 'when', label: 'Pedido em', sort: (row) => row.requestedAt, render: (row) => <>{dateTime(row.requestedAt)}<div className="soft small">{row.requestedBy}</div></> },
          {
            id: 'status', label: 'Resposta', sort: (row) => REQUEST_STATUS[row.status],
            render: (row) => (
              <>
                <Badge tone={row.status === 'APPROVED' ? 'ok' : row.status === 'DENIED' ? 'warn' : 'tag'}>{REQUEST_STATUS[row.status]}</Badge>
                {row.note && <div className="small">{row.note}</div>}
              </>
            ),
          },
        ]}
      />
    </Card>
  );
}

/** Aceita vírgula; vazio vira nulo; texto que não é número vira NaN. */
const coordinate = (text: string) => text.trim() ? Number(text.trim().replace(',', '.')) : null;

function PropertyDialog({ property, others, onClose }: { property: Property | null; others: Property[]; onClose: () => void }) {
  const { user, chooseProperty } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({
    name: property?.name ?? '',
    municipality: property?.municipality ?? '',
    uf: property?.uf ?? '',
    stateRegistration: property?.stateRegistration ?? '',
    officialPropertyCode: property?.officialPropertyCode ?? '',
    lat: property?.lat?.toString() ?? '',
    lon: property?.lon?.toString() ?? '',
  });
  const [active, setActive] = useState(property?.active ?? true);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const locate = () => {
    setProblem('');
    if (!navigator.geolocation || !window.isSecureContext) {
      setProblem('Este navegador não informa o lugar por este endereço. Digite os dois números.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        setForm((current) => ({ ...current, lat: coords.latitude.toFixed(6), lon: coords.longitude.toFixed(6) }));
      },
      (error) => {
        setLocating(false);
        setProblem(error.code === error.PERMISSION_DENIED
          ? 'O navegador não deixou ver o lugar. Libere a localização e tente de novo.'
          : 'Não foi possível achar o lugar agora. Tente de novo ou digite os dois números.');
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  const support = inSupport(user);
  /** O que troca a identidade da fazenda, ou a traz de volta: vai como pedido. */
  const asked: Record<string, unknown> = {};
  if (property && !support) {
    if (form.uf !== (property.uf ?? '')) asked.uf = form.uf;
    for (const key of ['stateRegistration', 'officialPropertyCode'] as const) {
      if (form[key].trim() !== (property[key] ?? '')) asked[key] = form[key].trim() || null;
    }
    if (active && !property.active) asked.active = true;
  }
  const needsApproval = Object.keys(asked).length > 0;
  const requesting = !support && (!property || needsApproval);

  const save = useMutation({
    mutationFn: async () => {
      const basic = {
        name: form.name.trim(),
        municipality: form.municipality.trim(),
        uf: form.uf,
      };
      const identity = {
        stateRegistration: form.stateRegistration.trim() || undefined,
        officialPropertyCode: form.officialPropertyCode.trim() || undefined,
      };
      if (!property) return send('POST', support ? '/properties' : '/properties/requests', { ...basic, ...identity });
      // Primeiro o pedido: se ele for recusado na hora, nada muda pela metade.
      if (needsApproval) await send('POST', '/properties/requests', { propertyId: property.id, ...asked });
      return send('PATCH', `/properties/${property.id}`, {
        ...basic,
        ...(needsApproval || !support ? {
          uf: property.uf,
          stateRegistration: property.stateRegistration ?? '',
          officialPropertyCode: property.officialPropertyCode ?? '',
          active: property.active && active,
        } : {
          stateRegistration: form.stateRegistration,
          officialPropertyCode: form.officialPropertyCode,
          active,
        }),
        lat: coordinate(form.lat),
        lon: coordinate(form.lon),
      });
    },
    onSuccess: () => {
      toast(requesting ? 'Pedido enviado. A resposta aparece em Propriedades.' : property ? 'Fazenda salva' : 'Propriedade cadastrada');
      onClose();
      // Desativou a que estava aberta: passa para outra em uso.
      const next = !active && property?.id === user.propertyId
        ? others.find((other) => other.active && other.id !== property.id)
        : undefined;
      // Nome e fuso da fazenda aberta vêm da sessão, por isso recarrega tudo.
      if (next) chooseProperty(next.id);
      else void client.invalidateQueries();
    },
  });

  const submit = () => {
    if (save.isPending) return;
    const lat = coordinate(form.lat);
    const lon = coordinate(form.lon);
    if (property && ((lat === null) !== (lon === null) || Number.isNaN(lat) || Number.isNaN(lon))) {
      setProblem('Informe latitude e longitude, as duas em números, ou deixe as duas vazias.');
      return;
    }
    setProblem('');
    save.mutate();
  };
  const verb = requesting ? 'Enviar pedido' : property ? 'Salvar fazenda' : 'Cadastrar propriedade';
  const error = problem || (save.error ? messageOf(save.error) : '');

  return (
    <Dialog
      title={property ? `Editar ${property.name}` : support ? 'Cadastrar propriedade' : 'Pedir fazenda nova'}
      onClose={onClose}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>{verb}</Button>
        </>
      )}
    >
      <div className="form">
        {error && <Notice tone="warn">{error}</Notice>}
        {!support && !property && <Notice>A fazenda passa a valer quando for autorizada.</Notice>}
        {needsApproval && <Notice>Mudar UF, inscrição ou código, ou voltar a usar a fazenda, precisa de autorização. O resto é salvo agora.</Notice>}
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
        {property && (
          <>
            <div className="form-row">
              <Field label="Latitude da sede" hint="Se souber">
                <input className="mono" inputMode="text" value={form.lat} onChange={set('lat')} />
              </Field>
              <Field label="Longitude da sede" hint="Se souber">
                <input className="mono" inputMode="text" value={form.lon} onChange={set('lon')} />
              </Field>
            </div>
            <div>
              <Button icon={LocateFixed} busy={locating} onClick={locate}>Usar minha localização</Button>
              <p className="soft small">Clique quando estiver na sede. O ponto serve para o mapa das viagens e só a sua organização vê.</p>
            </div>
            <label className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
              <span>Fazenda em uso<span className="soft small"> (desmarque para desativar)</span></span>
            </label>
          </>
        )}
      </div>
    </Dialog>
  );
}
