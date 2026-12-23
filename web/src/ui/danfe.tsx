import type { ReactNode } from 'react';

import { date } from '../lib/format';
import { DIRECTIONS, groupedKey, itemTotal, money, shownKey, totals, typedMoney, type Invoice, type Item } from '../lib/invoice';

export const cnpjText = (value: string) =>
  value.replace(/^(\w{2})(\w{3})(\w{3})(\w{4})(\d{2})$/, '$1.$2.$3/$4-$5');

const WARNING = 'SEM VALIDADE FISCAL';

/** Um quadro da folha. Sem dado, o quadro fica em branco: nada é completado. */
function Box({ label, span = 3, mono, num, children }: {
  label: string; span?: number; mono?: boolean; num?: boolean; children?: ReactNode;
}) {
  return (
    <div className={`dn-box dn-${span}`}>
      <small>{label}</small>
      <span className={[mono && 'mono', num && 'dn-num'].filter(Boolean).join(' ') || undefined}>{children}</span>
    </div>
  );
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="dn-section">
      {title && <h3>{title}</h3>}
      <div className="dn-grid">{children}</div>
    </section>
  );
}

const day = (value: string) => (value ? date(value) : '');

/** Prévia do DANFE, só para conferir. Sem código de barras, protocolo nem assinatura. */
export function Danfe({ invoice }: { invoice: Invoice }) {
  const { issuer, recipient, transport, totals: taxes } = invoice;
  const sum = totals(invoice);
  const items = invoice.items.filter((item) => Object.values(item).some(Boolean));
  const key = shownKey(invoice);
  const where = [issuer.city, issuer.uf].filter(Boolean).join(' / ');
  return (
    // Papel é claro também no tema escuro.
    <article className="danfe" data-theme="light" aria-label="Prévia do DANFE, sem validade fiscal">
      <div className="dn-mark" aria-hidden>{WARNING}</div>
      <p className="dn-strip">{WARNING} · rascunho não enviado à SEFAZ</p>

      <div className="dn-head">
        <div className="dn-issuer">
          <small>Emitente</small>
          <strong>{issuer.name}</strong>
          <span>{issuer.address}</span>
          <span>{[where, issuer.zip && `CEP ${issuer.zip}`].filter(Boolean).join(' · ')}</span>
          <span>{issuer.phone && `Telefone ${issuer.phone}`}</span>
        </div>
        <div className="dn-title">
          <strong>DANFE</strong>
          <span>Documento Auxiliar da Nota Fiscal Eletrônica</span>
          <b>{WARNING}</b>
          <span>{DIRECTIONS[invoice.direction] ?? 'Entrada / saída'}</span>
          <span>Nº <b>{invoice.number}</b> · Série <b>{invoice.series}</b></span>
        </div>
        <div className="dn-key">
          <small>Chave de acesso</small>
          <span className="mono">{key ? groupedKey(key) : 'Não informada'}</span>
          <small>Protocolo de autorização</small>
          <span>Não há: esta folha não foi autorizada pela SEFAZ.</span>
        </div>
      </div>

      <Section>
        <Box label="Natureza da operação" span={12}>{invoice.operation}</Box>
        <Box label="CNPJ" span={4} mono>{cnpjText(issuer.cnpj)}</Box>
        <Box label="Inscrição estadual">{issuer.ie}</Box>
        <Box label="IE do substituto tributário">{issuer.ieSt}</Box>
        <Box label="Regime tributário" span={2}>{issuer.regime}</Box>
      </Section>

      <Section title="Destinatário / remetente">
        <Box label="Nome ou razão social" span={6}>{recipient.name}</Box>
        <Box label="CNPJ" mono>{cnpjText(recipient.cnpj)}</Box>
        <Box label="Data da emissão">{day(invoice.issuedOn)}</Box>
        <Box label="Endereço" span={6}>{recipient.address}</Box>
        <Box label="Bairro">{recipient.district}</Box>
        <Box label="CEP">{recipient.zip}</Box>
        <Box label="Município" span={4}>{recipient.city}</Box>
        <Box label="UF" span={2}>{recipient.uf}</Box>
        <Box label="Inscrição estadual" span={2}>{recipient.ie}</Box>
        <Box label="Telefone" span={2}>{recipient.phone}</Box>
        <Box label="Data da saída" span={2}>{day(invoice.leftOn)}</Box>
      </Section>

      <Section title="Cálculo do imposto">
        <Box label="Base de cálculo do ICMS" num>{typedMoney(taxes.icmsBase)}</Box>
        <Box label="Valor do ICMS" num>{typedMoney(taxes.icms)}</Box>
        <Box label="Valor do IPI" num>{typedMoney(taxes.ipi)}</Box>
        <Box label="Valor dos produtos" num>{money(sum.products)}</Box>
        <Box label="Frete" span={2} num>{typedMoney(taxes.freight)}</Box>
        <Box label="Seguro" span={2} num>{typedMoney(taxes.insurance)}</Box>
        <Box label="Desconto" span={2} num>{typedMoney(taxes.discount)}</Box>
        <Box label="Outras despesas" span={2} num>{typedMoney(taxes.other)}</Box>
        <Box label="Valor total da nota" span={4} num><b>{money(sum.invoice)}</b></Box>
      </Section>

      <Section title="Transportador / volumes">
        <Box label="Nome ou razão social" span={4}>{transport.carrier}</Box>
        <Box label="Frete por conta" span={3}>{transport.mode}</Box>
        <Box label="Placa" span={2} mono>{transport.plate}</Box>
        <Box label="UF" span={1}>{transport.uf}</Box>
        <Box label="CNPJ" span={2} mono>{cnpjText(transport.cnpj)}</Box>
        <Box label="Quantidade">{transport.volumes}</Box>
        <Box label="Espécie">{transport.kind}</Box>
        <Box label="Peso bruto (kg)" num>{transport.grossKg}</Box>
        <Box label="Peso líquido (kg)" num>{transport.netKg}</Box>
      </Section>

      <Products items={items} />

      <Section title="Dados adicionais">
        <Box label="Informações complementares" span={12}><span className="dn-notes">{invoice.notes}</span></Box>
      </Section>
      <p className="dn-strip">{WARNING} · este sistema não emite nota fiscal</p>
    </article>
  );
}

const COLUMNS: [string, (item: Item) => string, string?][] = [
  ['Código', (item) => item.code, 'dn-c'],
  ['Descrição do produto', (item) => item.description, 'dn-wide'],
  ['NCM', (item) => item.ncm],
  ['CST', (item) => item.cst],
  ['CFOP', (item) => item.cfop],
  ['Un.', (item) => item.unit],
  ['Qtde', (item) => item.quantity, 'dn-num'],
  ['V. unitário', (item) => typedMoney(item.price), 'dn-num'],
  ['V. total', (item) => money(itemTotal(item)), 'dn-num'],
];

function Products({ items }: { items: Item[] }) {
  return (
    <section className="dn-section">
      <h3>Dados dos produtos</h3>
      <table className="dn-items">
        <thead>
          {/* O cabeçalho se repete em cada folha impressa, e o aviso vai junto. */}
          <tr className="dn-repeat"><th colSpan={COLUMNS.length}>{WARNING}</th></tr>
          <tr>{COLUMNS.map(([label, , style]) => <th key={label} className={style}>{label}</th>)}</tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={index}>
              {COLUMNS.map(([label, text, style]) => <td key={label} data-label={label} className={style}>{text(item)}</td>)}
            </tr>
          ))}
          {!items.length && <tr className="dn-none"><td colSpan={COLUMNS.length}>Nenhum item informado.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
