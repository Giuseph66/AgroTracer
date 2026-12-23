import { useState } from 'react';

import { useAuth } from '../lib/auth';
import { dateTime, plural, NONE } from '../lib/format';
import { AUDIT, label, NOTICE_KINDS, PROBLEMS, ROLES } from '../lib/labels';
import { useList } from '../lib/queries';
import type { AuditEntry } from '../lib/types';
import { Badge, Card, Empty, Field, Loaded, PageHead } from '../ui/kit';
import { DataTable } from '../ui/table';

const ACTIONS: Record<string, string> = {
  PARTNER_CREATED: 'Cadastro de parceiro',
  PARTNER_UPDATED: 'Mudança em parceiro',
  VEHICLE_CREATED: 'Cadastro de veículo',
  VEHICLE_UPDATED: 'Mudança em veículo',
  DRIVER_CREATED: 'Cadastro de motorista',
  DRIVER_UPDATED: 'Mudança em motorista',
  DOCUMENT_STORED: 'Documento guardado',
  HEALTH_PROTOCOL_CREATED: 'Regra do calendário',
  HEALTH_PROTOCOL_UPDATED: 'Mudança no calendário',
  PROPERTY_UPDATED: 'Mudança em propriedade',
  ORGANIZATION_UPDATED: 'Mudança na organização',
  SETTINGS_UPDATED: 'Mudança nos ajustes',
  PASSWORD_CHANGED: 'Troca de senha',
  BACKUP_EXPORTED: 'Cópia dos dados',
  USER_CREATED: 'Cadastro de pessoa',
  USER_ACCESS_UPDATED: 'Mudança de acesso',
  PAIRING_CODE_CREATED: 'Código de entrada',
  DEVICE_UPDATED: 'Mudança em aparelho',
  PROPERTY_CREATED: 'Cadastro de propriedade',
  CONFLICT_RESOLVED: 'Pendência resolvida',
  FIELD_NOTICE_RESOLVED: 'Aviso resolvido',
  DOCUMENT_READ: 'Documento aberto',
  CLIENT_CREATED: 'Cadastro de cliente',
  CLIENT_UPDATED: 'Mudança em cliente',
  CLIENT_SUSPENDED: 'Cliente suspenso',
  CLIENT_REACTIVATED: 'Cliente reativado',
  SUPPORT_STARTED: 'Entrada do suporte',
  SUPPORT_ENDED: 'Saída do suporte',
  SUPPORT_ALLOWED: 'Suporte liberado',
  SUPPORT_BLOCKED: 'Suporte fechado',
  API_KEY_CREATED: 'Criação de chave',
  API_KEY_REVOKED: 'Chave cancelada',
  PROFILE_UPDATED: 'Mudança nos próprios dados',
  SESSIONS_ENDED: 'Saída dos outros aparelhos',
  CLIENT_ADMIN_PASSWORD_RESET: 'Senha provisória de administrador',
  CATALOG_PRODUCT_CREATED: 'Cadastro de produto',
  CATALOG_PRODUCT_UPDATED: 'Mudança em produto',
  TWO_STEP_ENABLED: 'Duas etapas ligada',
  TWO_STEP_DISABLED: 'Duas etapas desligada',
  PLATFORM_ADMIN_SET: 'Administrador da plataforma',
};

/** A pessoa fez em si mesma: repetir o nome depois da frase não diz nada. */
const OWN = ['PASSWORD_CHANGED', 'PROFILE_UPDATED', 'SESSIONS_ENDED', 'TWO_STEP_ENABLED', 'TWO_STEP_DISABLED', 'PLATFORM_ADMIN_SET'];

const FIELDS: Record<string, string> = {
  kind: 'tipo', name: 'nome', cnpj: 'CNPJ', municipality: 'município', uf: 'UF', phone: 'telefone',
  inspectionCode: 'registro de inspeção', rntrc: 'RNTRC', rntrcValidUntil: 'validade do RNTRC',
  lat: 'localização', lon: 'localização', notes: 'observação', active: 'situação', plate: 'placa',
  description: 'descrição', capacityHead: 'capacidade', carrierPartnerId: 'transportadora',
  licenseValidUntil: 'validade do documento', licenseCategory: 'categoria da CNH', autonomous: 'autônomo',
  tradeName: 'nome fantasia', legalName: 'nome', email: 'e-mail', stateRegistration: 'inscrição estadual',
  officialPropertyCode: 'código oficial', productCode: 'produto', sex: 'sexo', minAgeMonths: 'idade mínima',
  maxAgeMonths: 'idade máxima', repeatDays: 'repetição', propertyId: 'fazenda', userId: 'entrada no sistema',
  note: 'anotação', activeIngredient: 'princípio ativo', withdrawalSlaughterDays: 'carência de abate',
  withdrawalMilkDays: 'carência de leite', target: 'doença que previne',
  'alerts.documentDays': 'prazo de documento', 'alerts.gtaDays': 'prazo da GTA', 'alerts.noWeightDays': 'tempo sem pesagem',
  'alerts.calvingDays': 'prazo de parto', 'alerts.withdrawalDays': 'fim da carência', 'alerts.silentDeviceDays': 'celular sem sinal',
  'alerts.examDays': 'espera de exame', 'herd.targetWeightKg': 'peso de venda', 'shipment.requireGta': 'GTA na saída',
  'shipment.requireInvoice': 'nota fiscal na saída', 'shipment.requireLoaded': 'conferência do carregamento',
  'tracking.enabled': 'rastreio', 'tracking.intervalSeconds': 'tempo do rastreio', 'trough.scale': 'escala do cocho',
};

type Entry = AuditEntry & { bySupport: boolean };

const text = (value: unknown) => typeof value === 'string' ? value : '';

function sentence(entry: AuditEntry): string {
  const detail = entry.detail ?? {};
  const notice = entry.action === 'FIELD_NOTICE_RESOLVED';
  const target = notice ? NOTICE_KINDS[text(detail.kind)]?.toLowerCase() ?? '' : {
    USER: entry.targetName ?? 'uma pessoa',
    DEVICE: entry.targetName ?? '',
    PROPERTY: text(detail.name),
    PARTNER: text(detail.name),
    DRIVER: text(detail.name),
    VEHICLE: text(detail.plate),
    DOCUMENT: text(detail.name),
    HEALTH_PROTOCOL: text(detail.name),
    ORGANIZATION: text(detail.name),
    API_KEY: text(detail.name),
    CONFLICT: PROBLEMS[text(detail.type)]?.title.toLowerCase() ?? '',
  }[entry.targetType ?? ''] ?? entry.targetName ?? text(detail.name);
  const separator = (notice || entry.targetType === 'CONFLICT') && target ? ': ' : ' ';
  // Ação que a tela ainda não conhece vira frase genérica, nunca o código.
  const what = AUDIT[entry.action] ?? 'fez uma mudança';
  return `${entry.actorName ?? 'Alguém'} ${what}${target && !OWN.includes(entry.action) ? separator + target : ''}`;
}

const UI_MODE_NAMES: Record<string, string> = {
  management: 'Gestão', field: 'Campo', operator: 'Operador', technical: 'Técnico',
};

function details(entry: AuditEntry): string[] {
  const detail = entry.detail ?? {};
  const device = entry.targetType === 'DEVICE';
  const status: Record<string, string> = device
    ? { ACTIVE: 'Aparelho liberado', BLOCKED: 'Aparelho bloqueado' }
    : { ACTIVE: 'Acesso liberado', SUSPENDED: 'Acesso suspenso' };
  const name = text(detail.name) || text(detail.label);
  // Cadastros mandam `changed`; organização, fazenda, cliente e conta mandam `fields`.
  const changed = [detail.changed, detail.fields].flatMap((list) => Array.isArray(list) ? list : []);
  return [
    ['USER', 'DEVICE'].includes(entry.targetType ?? '') && name && `Nome: ${name}`,
    changed.length > 0 &&
      `Mudou: ${[...new Set(changed.map((field) => FIELDS[String(field)] ?? 'outro dado'))].join(', ')}`,
    text(detail.email) && `E-mail: ${text(detail.email)}`,
    detail.passwordChanged === true && 'Trocou a senha',
    detail.emailChanged === true && 'Trocou o e-mail',
    detail.phoneChanged === true && 'Trocou o telefone',
    'uiMode' in detail && `Modo do aplicativo: ${UI_MODE_NAMES[text(detail.uiMode)] ?? 'a pessoa escolhe'}`,
    detail.twoStepReset === true && 'Tirou a verificação em duas etapas',
    // Zero quer dizer todas: não pode sumir.
    typeof detail.properties === 'number' &&
      `Fazendas: ${detail.properties === 0 ? 'todas' : plural(detail.properties, 'marcada', 'marcadas')}`,
    text(detail.reason) && `Motivo: ${text(detail.reason)}`,
    Array.isArray(detail.roles) && `Papéis: ${detail.roles.map((code) => label(ROLES, String(code))).join(', ')}`,
    status[text(detail.status)],
    detail.outcome === 'RESOLVED' && 'Marcada como resolvida',
    detail.outcome === 'DISCARDED' && 'Descartada',
    text(detail.note) && `Anotação: ${text(detail.note)}`,
  ].filter((item): item is string => !!item);
}

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function AuditPage() {
  // O livro é da organização inteira: a API recusa quem só alcança algumas fazendas.
  const restricted = !!(useAuth().user as { propertyIds?: string[] | null }).propertyIds;
  return (
    <>
      <PageHead title="Quem mexeu">Mudanças em pessoas, aparelhos, cadastros, acessos e pendências.</PageHead>
      <Card flush>
        {restricted
          ? <Empty title="Só para quem vê todas as fazendas">Peça ao administrador da sua organização.</Empty>
          : <Book />}
      </Card>
    </>
  );
}

function Book() {
  const query = useList<Entry[]>(['audit'], '/audit');
  return (
    <Loaded query={query}>{(entries) => entries.length === 0
      ? <Empty title="Nenhuma mudança registrada">Cadastros, códigos gerados e bloqueios aparecem aqui.</Empty>
      : <Entries entries={entries} />}
    </Loaded>
  );
}

function Entries({ entries }: { entries: Entry[] }) {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [support, setSupport] = useState(false);
  const term = plain(search.trim());
  const rows = entries.filter((entry) =>
    (!action || entry.action === action) &&
    (!support || entry.bySupport) &&
    (!term || plain([sentence(entry), ...details(entry)].join(' ')).includes(term)));
  const actions = [...new Set(entries.map((entry) => entry.action))];

  return (
    <>
      <div className="filters">
        <Field label="Procurar" className="grow">
          <input type="search" placeholder="Nome ou palavra" value={search} onChange={(event) => setSearch(event.target.value)} />
        </Field>
        <Field label="O que foi feito">
          <select value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="">Tudo</option>
            {actions.map((code) => <option key={code} value={code}>{ACTIONS[code] ?? 'Outra mudança'}</option>)}
          </select>
        </Field>
        <label className="check">
          <input type="checkbox" checked={support} onChange={(event) => setSupport(event.target.checked)} />
          Só o que o suporte fez
        </label>
      </div>
      {rows.length === 0
        ? <Empty title="Nada com esse filtro">{support && !entries.some((entry) => entry.bySupport) ? 'O suporte não mexeu em nada.' : 'Mude a busca ou escolha Tudo.'}</Empty>
        : (
          <div>
          <DataTable
            rows={rows}
            rowKey={(entry) => entry.id}
            noun={['mudança', 'mudanças']}
            columns={[
              { id: 'at', label: 'Quando', sort: (entry) => entry.at, render: (entry) => <span style={{ whiteSpace: 'nowrap' }}>{dateTime(entry.at)}</span> },
              {
                id: 'what',
                wide: true,
                label: 'O que aconteceu',
                render: (entry) => <>{sentence(entry)} {entry.bySupport && <Badge tone="tag">Suporte</Badge>}</>,
              },
              {
                id: 'detail',
                wide: true,
                label: 'Detalhes',
                render: (entry) => {
                  const list = details(entry);
                  return list.length === 0 ? NONE : list.map((item) => <div key={item} className="small break">{item}</div>);
                },
              },
            ]}
          />
          </div>
        )}
      {entries.length >= 300 && <p className="soft small" style={{ padding: '0 20px 12px' }}>Aparecem só as últimas 300 ações.</p>}
    </>
  );
}
