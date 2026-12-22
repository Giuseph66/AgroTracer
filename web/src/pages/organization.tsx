import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';

import { ApiError, download, get, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { today } from '../lib/format';
import { Button, Card, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';

type Organization = {
  legalName: string;
  tradeName: string | null;
  cnpj: string | null;
  phone: string | null;
  email: string | null;
  municipality: string | null;
  uf: string | null;
};

const STATES = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

export function OrganizationPage() {
  const { hasRole } = useAuth();
  const query = useQuery({
    queryKey: ['organization'],
    queryFn: async () => (await get<{ data: Organization }>('/organization')).data,
  });
  return (
    <>
      <PageHead title="Organização">Os dados da sua organização.</PageHead>
      <div className="grid-2">
        <Card title="Dados">
          <Loaded query={query}>{(organization) => <OrganizationForm organization={organization} />}</Loaded>
        </Card>
        {hasRole('PROD', 'ADMO') && <Backup />}
      </div>
    </>
  );
}

function OrganizationForm({ organization }: { organization: Organization }) {
  const { hasRole } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const canEdit = hasRole('ADMO', 'ADMP');
  const [form, setForm] = useState(() => ({
    legalName: organization.legalName,
    tradeName: organization.tradeName ?? '',
    cnpj: organization.cnpj ?? '',
    phone: organization.phone ?? '',
    email: organization.email ?? '',
    municipality: organization.municipality ?? '',
    uf: organization.uf ?? '',
  }));
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));
  const save = useMutation({
    mutationFn: () => send('PATCH', '/organization', form),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['organization'] });
      toast('Dados salvos');
    },
  });
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canEdit && !save.isPending) save.mutate();
      }}
    >
      {!canEdit && <Notice>Só o administrador muda estes dados.</Notice>}
      {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
      <Field label="Nome">
        <input required minLength={2} maxLength={160} disabled={!canEdit} value={form.legalName} onChange={set('legalName')} />
      </Field>
      <Field label="Nome fantasia" hint="Se tiver">
        <input maxLength={160} disabled={!canEdit} value={form.tradeName} onChange={set('tradeName')} />
      </Field>
      <div className="form-row">
        <Field label="CNPJ" hint="Se tiver">
          <input className="mono" maxLength={18} disabled={!canEdit} value={form.cnpj} onChange={set('cnpj')} />
        </Field>
        <Field label="Telefone">
          <input type="tel" maxLength={30} disabled={!canEdit} value={form.phone} onChange={set('phone')} />
        </Field>
      </div>
      <Field label="E-mail">
        <input type="email" maxLength={120} disabled={!canEdit} value={form.email} onChange={set('email')} />
      </Field>
      <div className="form-row">
        <Field label="Município">
          <input maxLength={80} disabled={!canEdit} value={form.municipality} onChange={set('municipality')} />
        </Field>
        <Field label="UF">
          <select disabled={!canEdit} value={form.uf} onChange={set('uf')}>
            <option value="">Escolha</option>
            {STATES.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
          </select>
        </Field>
      </div>
      {canEdit && (
        <div>
          <Button type="submit" variant="primary" busy={save.isPending}>Salvar dados</Button>
        </div>
      )}
    </form>
  );
}

function Backup() {
  const copy = useMutation({
    mutationFn: () => download('/organization/backup', `copia-${today()}.json`),
  });
  return (
    <Card title="Cópia dos dados">
      <div className="options">
        <p>Um arquivo com os cadastros, os animais, o histórico, os embarques e a lista de documentos da organização.</p>
        <p className="soft">É uma cópia para guardar. Ela não devolve os dados sozinha e não leva os arquivos anexados nem senhas.</p>
        <p className="soft">O arquivo tem nomes e telefones. Guarde em lugar seguro.</p>
        {copy.error && (
          <Notice tone="warn">
            {copy.error instanceof ApiError ? copy.error.message : 'A cópia não chegou inteira. Tente de novo.'}
          </Notice>
        )}
        {copy.isSuccess && <Notice tone="ok">Cópia baixada. Confira a pasta de downloads.</Notice>}
        <div>
          <Button icon={Download} busy={copy.isPending} onClick={() => copy.mutate()}>Baixar cópia dos dados</Button>
        </div>
      </div>
    </Card>
  );
}
