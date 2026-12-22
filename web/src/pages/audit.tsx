import { useState } from 'react';

import { dateTime } from '../lib/format';
import { AUDIT, label, PROBLEMS } from '../lib/labels';
import { useList } from '../lib/queries';
import type { AuditEntry } from '../lib/types';
import { Card, Empty, Field, Loaded, PageHead } from '../ui/kit';
import { DataTable } from '../ui/table';

// Cópia dos nomes do catálogo da API: quem audita não pode consultar /admin/roles.
const ROLES: Record<string, string> = {
  OPER: 'Operador de curral',
  PROD: 'Produtor / gestor',
  TECN: 'Técnico agropecuário',
  VETE: 'Veterinário',
  CERT: 'Certificador',
  TRAN: 'Transportador',
  FRIG: 'Operador de frigorífico',
  AUDI: 'Auditor',
  ADMO: 'Administrador da organização',
  ADMP: 'Administrador da plataforma',
  PUBL: 'Consulta pública',
};

const ACTIONS: Record<string, string> = {
  USER_CREATED: 'Cadastro de pessoa',
  USER_ACCESS_UPDATED: 'Mudança de acesso',
  PAIRING_CODE_CREATED: 'Código de entrada',
  DEVICE_UPDATED: 'Mudança em aparelho',
  PROPERTY_CREATED: 'Cadastro de propriedade',
  CONFLICT_RESOLVED: 'Pendência resolvida',
};

const text = (value: unknown) => typeof value === 'string' ? value : '';

function sentence(entry: AuditEntry): string {
  const detail = entry.detail ?? {};
  const target = {
    USER: entry.targetName ?? 'uma pessoa',
    DEVICE: entry.targetName ?? '',
    PROPERTY: text(detail.name),
    CONFLICT: PROBLEMS[text(detail.type)]?.title.toLowerCase() ?? '',
  }[entry.targetType ?? ''] ?? entry.targetName ?? '';
  const separator = entry.targetType === 'CONFLICT' && target ? ': ' : ' ';
  return `${entry.actorName ?? 'Alguém'} ${label(AUDIT, entry.action)}${target && separator + target}`;
}

function details(entry: AuditEntry): string[] {
  const detail = entry.detail ?? {};
  const device = entry.targetType === 'DEVICE';
  const status: Record<string, string> = device
    ? { ACTIVE: 'Aparelho liberado', BLOCKED: 'Aparelho bloqueado' }
    : { ACTIVE: 'Acesso liberado', SUSPENDED: 'Acesso suspenso' };
  const name = text(detail.name) || text(detail.label);
  return [
    entry.targetType !== 'PROPERTY' && name && `Nome: ${name}`,
    text(detail.email) && `E-mail: ${text(detail.email)}`,
    detail.passwordChanged === true && 'Trocou a senha',
    Array.isArray(detail.roles) && `Papéis: ${detail.roles.map((code) => label(ROLES, String(code))).join(', ')}`,
    status[text(detail.status)],
    detail.outcome === 'RESOLVED' && 'Marcada como resolvida',
    detail.outcome === 'DISCARDED' && 'Descartada',
    text(detail.note) && `Anotação: ${text(detail.note)}`,
  ].filter((item): item is string => !!item);
}

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function AuditPage() {
  const query = useList<AuditEntry[]>(['audit'], '/audit');
  return (
    <>
      <PageHead title="Quem mexeu">Mudanças em pessoas, aparelhos, propriedades e pendências.</PageHead>
      <Card flush>
        <Loaded query={query}>{(entries) => entries.length === 0
          ? <Empty title="Nenhuma mudança registrada">Cadastros, códigos gerados e bloqueios aparecem aqui.</Empty>
          : <Entries entries={entries} />}
        </Loaded>
      </Card>
    </>
  );
}

function Entries({ entries }: { entries: AuditEntry[] }) {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const term = plain(search.trim());
  const rows = entries.filter((entry) =>
    (!action || entry.action === action) &&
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
            {actions.map((code) => <option key={code} value={code}>{ACTIONS[code] ?? code}</option>)}
          </select>
        </Field>
      </div>
      {rows.length === 0
        ? <Empty title="Nada com esse filtro">Mude a busca ou escolha Tudo.</Empty>
        : (
          <DataTable
            rows={rows}
            rowKey={(entry) => entry.id}
            noun={['mudança', 'mudanças']}
            columns={[
              { id: 'at', label: 'Quando', sort: (entry) => entry.at, render: (entry) => <span style={{ whiteSpace: 'nowrap' }}>{dateTime(entry.at)}</span> },
              { id: 'what', label: 'O que aconteceu', render: sentence },
              {
                id: 'detail',
                label: 'Detalhes',
                render: (entry) => {
                  const list = details(entry);
                  return list.length === 0 ? '—' : list.map((item) => <div key={item} className="small break">{item}</div>);
                },
              },
            ]}
          />
        )}
      {entries.length >= 300 && <p className="soft small" style={{ padding: '0 20px 12px' }}>Aparecem só as últimas 300 ações.</p>}
    </>
  );
}
