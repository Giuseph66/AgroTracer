import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Syringe } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { inHerd, inWithdrawal, onFarm } from '../lib/animals';
import { ApiError, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, NONE, number, occurredAt, plural, today } from '../lib/format';
import { label, PRODUCT_KINDS } from '../lib/labels';
import { useAnimals, usePaddocks, useProducts } from '../lib/queries';
import { useRecord, type Fact } from '../lib/record';
import type { Animal, Product } from '../lib/types';
import { uuidv7 } from '../lib/uuid';
import { AnimalPicker } from '../ui/animal-picker';
import { Badge, Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';

const DAY_MS = 86_400_000;
const CATALOG_ROLES = ['VETE', 'PROD', 'TECN', 'ADMO'];

export function HealthPage() {
  const { canRecord, hasRole } = useAuth();
  const animals = useAnimals();
  const products = useProducts(true);
  const [dialog, setDialog] = useState<'apply' | 'product' | null>(null);
  const manages = hasRole(...CATALOG_ROLES);
  return (
    <>
      <PageHead
        title="Vacinas e remédios"
        actions={canRecord('VACCINATION') && (
          <Button variant="primary" icon={Syringe} onClick={() => setDialog('apply')}>Registrar aplicação</Button>
        )}
      >
        Quem ainda está em carência e quais produtos o campo pode aplicar.
      </PageHead>
      <div className="stack">
        <Card title="Em carência agora" flush>
          <Loaded query={animals}>{(data) => <Withdrawal animals={data} />}</Loaded>
        </Card>
        <Card
          title="Produtos"
          flush
          action={manages && <Button icon={Plus} onClick={() => setDialog('product')}>Cadastrar produto</Button>}
        >
          <Loaded query={products}>{(data) => <Products products={data} manages={manages} />}</Loaded>
        </Card>
      </div>
      {dialog === 'apply' && <ApplyDialog onClose={() => setDialog(null)} />}
      {dialog === 'product' && <ProductDialog onClose={() => setDialog(null)} />}
    </>
  );
}

function Withdrawal({ animals }: { animals: Animal[] }) {
  const rows = animals
    .filter((animal) => inHerd(animal) && inWithdrawal(animal))
    .sort((a, b) => Date.parse(a.withdrawalUntil!) - Date.parse(b.withdrawalUntil!));
  if (rows.length === 0) {
    return <Empty title="Nenhum animal em carência">Pela carência de abate, todo o rebanho está liberado.</Empty>;
  }
  const daysLeft = (animal: Animal) => Math.ceil((Date.parse(animal.withdrawalUntil!) - Date.now()) / DAY_MS);
  return (
    <DataTable
      rows={rows}
      rowKey={(animal) => animal.animalId}
      noun={['animal', 'animais']}
      columns={[
        {
          id: 'tag',
          label: 'Brinco',
          render: (animal) => (
            <Link to={`/rebanho/${animal.animalId}`} aria-label={`Abrir ficha do brinco ${animal.visualTagNumber ?? 'sem número'}`}>
              <EarTag number={animal.visualTagNumber} size={38} />
            </Link>
          ),
        },
        { id: 'until', label: 'Liberado em', render: (animal) => date(animal.withdrawalUntil) },
        {
          id: 'left',
          label: 'Quanto falta',
          render: (animal) => `${daysLeft(animal) === 1 ? 'Falta' : 'Faltam'} ${plural(daysLeft(animal), 'dia', 'dias')}`,
        },
      ]}
    />
  );
}

function Products({ products, manages }: { products: Product[]; manages: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: (product: Product) =>
      send('PATCH', `/catalog/vet-products/${encodeURIComponent(product.code)}`, { active: !product.active }),
    onSuccess: async (_, product) => {
      await client.invalidateQueries({ queryKey: ['products'] });
      toast(product.active ? `${product.name} saiu do celular` : `${product.name} voltou ao celular`);
    },
  });
  if (products.length === 0) {
    return (
      <Empty title="Nenhum produto cadastrado">
        {manages ? 'Cadastre o primeiro produto para registrar aplicações.' : 'Peça ao responsável pela fazenda para cadastrar os produtos.'}
      </Empty>
    );
  }
  return (
    <>
      {toggle.error && <div style={{ padding: '0 20px 12px' }}><Notice tone="warn">{messageOf(toggle.error)}</Notice></div>}
      <DataTable
        rows={products}
        rowKey={(product) => product.code}
        noun={['produto', 'produtos']}
        columns={[
          {
            id: 'name',
            label: 'Produto',
            sort: (product) => product.name,
            render: (product) => (
              <>
                <strong>{product.name}</strong>
                <div className="soft small">{product.activeIngredient || NONE}</div>
              </>
            ),
          },
          { id: 'kind', label: 'Tipo', sort: (product) => label(PRODUCT_KINDS, product.kind), render: (product) => label(PRODUCT_KINDS, product.kind) },
          { id: 'slaughter', label: 'Carência abate', numeric: true, sort: (product) => product.withdrawalSlaughterDays, render: (product) => plural(product.withdrawalSlaughterDays, 'dia', 'dias') },
          { id: 'milk', label: 'Carência leite', numeric: true, sort: (product) => product.withdrawalMilkDays, render: (product) => plural(product.withdrawalMilkDays, 'dia', 'dias') },
          {
            id: 'active',
            label: 'No celular',
            render: (product) => (
              <span className="row" style={{ flexWrap: 'nowrap' }}>
                <Badge tone={product.active ? 'ok' : 'plain'}>{product.active ? 'Aparece' : 'Não aparece'}</Badge>
                {product.own && manages && (
                  <Button
                    small
                    busy={toggle.isPending && toggle.variables?.code === product.code}
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(product)}
                  >
                    {product.active ? 'Desligar' : 'Ligar'}
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />
    </>
  );
}

function ApplyDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const products = useProducts();
  const animals = useAnimals();
  const paddocks = usePaddocks();
  const record = useRecord();
  const [batchId] = useState(uuidv7);
  const [productRef, setProductRef] = useState('');
  const [dosage, setDosage] = useState('');
  const [day, setDay] = useState(today);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState('');

  // Sem resposta do servidor, o reenvio tem de ser idêntico: os ids são reusados pela posição na lista.
  const interrupted = record.error instanceof ApiError && (record.error.status === 0 || record.error.status >= 429);
  const product = products.data?.find((item) => item.code === productRef);
  const release = product && day ? new Date(Date.parse(occurredAt(day)) + product.withdrawalSlaughterDays * DAY_MS).toISOString() : null;

  const submit = () => {
    if (record.isPending) return;
    let facts: Fact | Fact[];
    if (interrupted && record.variables) {
      facts = record.variables;
    } else {
      const chosen = (animals.data ?? []).filter((animal) => onFarm(animal) && selected.has(animal.animalId));
      const missing = !product ? 'Escolha o produto.'
        : !dosage.trim() ? 'Informe a dose.'
        : chosen.length === 0 ? 'Escolha ao menos um animal.'
        : '';
      setProblem(missing);
      if (missing) return;
      const when = occurredAt(day);
      facts = chosen.map((animal) => ({
        eventType: 'VACCINATION',
        animalId: animal.animalId,
        occurredAt: when,
        payload: { productRef, dosage: dosage.trim(), batchId },
      }));
    }
    record.mutate(facts, {
      onSuccess: ({ total, refused }) => {
        if (refused.length === 0) {
          toast(`Aplicação registrada em ${plural(total, 'animal', 'animais')}`);
          onClose();
          return;
        }
        setSelected(new Set(refused.map((item) => item.fact.animalId!)));
        setProblem(`${plural(total - refused.length, 'aplicação registrada', 'aplicações registradas')} e ${plural(refused.length, 'recusada', 'recusadas')}. ${refused[0].message} Só os recusados continuam marcados.`);
      },
    });
  };

  return (
    <Dialog
      title="Registrar aplicação"
      wide
      onClose={() => { if (!record.isPending) onClose(); }}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose} disabled={record.isPending}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>Registrar aplicação</Button>
        </>
      )}
    >
      <div className="form">
        {record.error
          ? (
            <Notice tone="warn">
              {messageOf(record.error)}
              {interrupted && ' Toque em Registrar aplicação para terminar de enviar. Nada é gravado duas vezes enquanto esta janela estiver aberta.'}
            </Notice>
          )
          : problem && <Notice tone="warn">{problem}</Notice>}
        <fieldset className="form" disabled={record.isPending || interrupted} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <Loaded query={products}>
            {(data) => data.length === 0
              ? <Empty title="Nenhum produto disponível">Cadastre ou ligue um produto antes de registrar.</Empty>
              : (
                <Field label="Produto">
                  <select required value={productRef} onChange={(event) => setProductRef(event.target.value)}>
                    <option value="">Escolha o produto</option>
                    {data.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
                  </select>
                </Field>
              )}
          </Loaded>
          {product && (
            <Notice>
              {product.withdrawalSlaughterDays === 0
                ? 'Sem carência para abate.'
                : `Carne: ${plural(product.withdrawalSlaughterDays, 'dia', 'dias')} de carência. Os animais ficam liberados para abate em ${date(release)}.`}
              {product.withdrawalMilkDays > 0 && ` Leite: ${number(product.withdrawalMilkDays)} ${product.withdrawalMilkDays === 1 ? 'dia' : 'dias'} de carência.`}
            </Notice>
          )}
          <div className="form-row">
            <Field label="Dose">
              <input required value={dosage} onChange={(event) => setDosage(event.target.value)} />
            </Field>
            <Field label="Dia da aplicação">
              <input type="date" required max={today()} value={day} onChange={(event) => setDay(event.target.value)} />
            </Field>
          </div>
          <div onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault(); }}>
            <Loaded query={animals}>
              {(herd) => (
                <Loaded query={paddocks}>
                  {(places) => {
                    const available = herd.filter(onFarm);
                    return available.length === 0
                      ? <Empty title="Nenhum animal na fazenda">Cadastre animais antes de registrar a aplicação.</Empty>
                      : <AnimalPicker animals={available} paddocks={places} selected={selected} onChange={setSelected} />;
                  }}
                </Loaded>
              )}
            </Loaded>
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

function ProductDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Product['kind'] | ''>('');
  const [ingredient, setIngredient] = useState('');
  const [slaughter, setSlaughter] = useState('');
  const [milk, setMilk] = useState('');
  const [missingKind, setMissingKind] = useState(false);
  const create = useMutation({
    mutationFn: () => send('POST', '/catalog/vet-products', {
      name: name.trim(),
      kind,
      activeIngredient: ingredient.trim() || undefined,
      withdrawalSlaughterDays: Number(slaughter),
      withdrawalMilkDays: Number(milk),
    }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['products'] });
      toast('Produto cadastrado');
      onClose();
    },
  });
  return (
    <Dialog
      title="Cadastrar produto"
      onClose={onClose}
      onSubmit={() => {
        setMissingKind(!kind);
        if (kind && !create.isPending) create.mutate();
      }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>Cadastrar produto</Button>
        </>
      )}
    >
      <div className="form">
        {create.error && <Notice tone="warn">{messageOf(create.error)}</Notice>}
        {missingKind && !kind && <Notice tone="warn">Escolha o tipo do produto.</Notice>}
        <Field label="Nome">
          <input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Choice
          label="Tipo"
          value={kind}
          options={Object.entries(PRODUCT_KINDS).map(([value, text]) => ({ value: value as Product['kind'], label: text }))}
          onChange={setKind}
        />
        <Field label="Princípio ativo" hint="Se souber">
          <input maxLength={120} value={ingredient} onChange={(event) => setIngredient(event.target.value)} />
        </Field>
        <div className="form-row">
          <Field label="Carência para abate, em dias">
            <input type="number" inputMode="numeric" required min={0} max={365} step={1} value={slaughter} onChange={(event) => setSlaughter(event.target.value)} />
          </Field>
          <Field label="Carência para leite, em dias">
            <input type="number" inputMode="numeric" required min={0} max={365} step={1} value={milk} onChange={(event) => setMilk(event.target.value)} />
          </Field>
        </div>
        <Notice>Confira a carência na bula. Ela não pode ser mudada depois. Use 0 se não houver.</Notice>
      </div>
    </Dialog>
  );
}
