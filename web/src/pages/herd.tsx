import { Download, Plus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { average, calfWithoutBrucellosis, inHerd, inWithdrawal, phase, phaseOf, PHASES, StatusBadges, statusWords } from '../lib/animals';
import { download } from '../lib/api';
import { words } from '../lib/find';
import { usePageSearch } from '../lib/page-search';
import { useAuth } from '../lib/auth';
import { age, ago, kg, NONE, number, today } from '../lib/format';
import { BREEDS, label } from '../lib/labels';
import { useAnimals, usePaddocks, usePartners } from '../lib/queries';
import { PickerField } from '../ui/picker';
import { inSupport } from '../lib/support';
import { useRecord } from '../lib/record';
import { useTerm } from '../lib/settings';
import type { Animal, Paddock } from '../lib/types';
import { uuidv7 } from '../lib/uuid';
import { Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';

const situations = (noWeightDays: number): { id: string; label: string; match: (animal: Animal) => boolean }[] => [
  { id: '', label: 'No rebanho', match: inHerd },
  { id: 'quarentena', label: 'Em quarentena', match: (a) => inHerd(a) && !!a.quarantined },
  { id: 'carencia', label: 'Em carência', match: (a) => inHerd(a) && inWithdrawal(a) },
  { id: 'viagem', label: 'Em viagem', match: (a) => a.lifecycleStatus === 'IN_TRANSIT' },
  { id: 'sem-chip', label: 'Sem chip', match: (a) => inHerd(a) && !a.rfidCode },
  { id: 'sem-oficial', label: 'Sem número oficial', match: (a) => inHerd(a) && !a.officialAnimalId },
  {
    id: 'sem-peso',
    label: `Sem pesagem há mais de ${noWeightDays} dias`,
    match: (a) => inHerd(a) && (!a.lastWeightAt || Date.now() - new Date(a.lastWeightAt).getTime() > noWeightDays * 86_400_000),
  },
  { id: 'bezerra-sem-brucelose', label: 'Bezerra sem brucelose', match: calfWithoutBrucellosis },
  { id: 'fora', label: 'Mortos, abatidos e que saíram', match: (a) => !inHerd(a) },
];

export function HerdPage() {
  const { user, can, canRecord } = useAuth();
  const query = useAnimals();
  const [registering, setRegistering] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<unknown>(null);

  const exportSheet = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      await download('/reports/animals.csv', 'animais.csv');
    } catch (error) {
      setDownloadError(error);
    } finally {
      setDownloading(false);
    }
  };

  const register = canRecord('REGISTER_ANIMAL')
    ? <Button variant="primary" icon={Plus} onClick={() => setRegistering(true)}>Cadastrar animal</Button>
    : undefined;

  return (
    <>
      <PageHead
        title="Animais"
        actions={(
          <>
            {can('reports.export') && !inSupport(user) && <Button icon={Download} busy={downloading} onClick={exportSheet}>Baixar planilha</Button>}
            {register}
          </>
        )}
      />
      <div className="stack">
        {!!downloadError && <Notice tone="warn">{messageOf(downloadError)}</Notice>}
        <Card flush>
          <Loaded query={query}>
            {(animals) => animals.length === 0
              ? (
                <Empty title="Nenhum animal cadastrado" action={register}>
                  {register ? 'Cadastre o primeiro animal para começar o rebanho.' : 'Os animais aparecem aqui quando forem cadastrados.'}
                </Empty>
              )
              : <Herd animals={animals} />}
          </Loaded>
        </Card>
      </div>
      {registering && <RegisterDialog animals={query.data ?? []} onClose={() => setRegistering(false)} />}
    </>
  );
}

function Herd({ animals }: { animals: Animal[] }) {
  const navigate = useNavigate();
  const paddocks = usePaddocks().data;
  const [params, setParams] = useSearchParams();
  const { shows } = useAuth();
  const list = situations(useTerm('alerts.noWeightDays', 60)).filter((item) => item.id !== 'sem-chip' || shows('CHIP'));
  const situation = list.find((item) => item.id === params.get('situacao')) ?? list[0]!;
  const paddockId = params.get('pasto') ?? '';
  const phaseParam = params.get('fase') ?? '';
  const phaseId = phaseParam === 'sem' || PHASES.some((item) => item.id === phaseParam) ? phaseParam : '';

  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  const chosen = useMemo(() => animals.filter((animal) =>
    situation.match(animal) &&
    (!paddockId || animal.paddockId === paddockId) &&
    (!phaseId || (phaseOf(animal)?.id ?? 'sem') === phaseId)), [animals, situation, paddockId, phaseId]);
  const text = useCallback((animal: Animal) => words(
    animal.visualTagNumber, animal.rfidCode, animal.secondaryRfidCode, animal.officialAnimalId, animal.herdLot,
    animal.sex === 'F' ? 'Fêmea' : 'Macho', animal.breedCode && label(BREEDS, animal.breedCode), phase(animal),
    statusWords(animal), paddocks?.find((paddock) => paddock.id === animal.paddockId)?.name,
  ), [paddocks]);
  // A busca do alto vale para a lista e para os números em cima dela.
  const { rows, query, clear: clearSearch } = usePageSearch(chosen, text);
  const clear = () => {
    clearSearch();
    setParams({}, { replace: true });
  };

  const columns = useMemo(() => tableColumns(paddocks), [paddocks]);
  const filtered = !!(query || situation.id || paddockId || phaseId);

  return (
    <>
      <div className="stats" style={{ borderBottom: '1px solid var(--line)' }}>
        <div className="stat"><span>Cabeças</span><strong>{number(rows.length)}</strong></div>
        <div className="stat">
          <span>Peso médio</span>
          <strong>{kg(average(rows.map((a) => a.lastWeightKg)))}</strong>
          <small className="soft">de {number(rows.filter((a) => a.lastWeightKg !== null).length)} com pesagem</small>
        </div>
        <div className="stat"><span>Com chip</span><strong>{number(rows.filter((a) => a.rfidCode).length)}</strong></div>
        <div className="stat"><span>Com número oficial</span><strong>{number(rows.filter((a) => a.officialAnimalId).length)}</strong></div>
      </div>
      <div className="filters">
        <Field label="Situação">
          <select value={situation.id} onChange={(event) => setParam('situacao', event.target.value)}>
            {list.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </Field>
        <Field label="Fase">
          <select value={phaseId} onChange={(event) => setParam('fase', event.target.value)}>
            <option value="">Todas as fases</option>
            {PHASES.map((item) => <option key={item.id} value={item.id}>{item.group}</option>)}
            <option value="sem">Não informada</option>
          </select>
        </Field>
        <Field label="Pasto">
          <select value={paddockId} onChange={(event) => setParam('pasto', event.target.value)}>
            <option value="">Todos os pastos</option>
            {paddocks?.map((paddock) => <option key={paddock.id} value={paddock.id}>{paddock.name}</option>)}
          </select>
        </Field>
      </div>
      {situation.id === 'bezerra-sem-brucelose' && (
        <p className="soft small" style={{ padding: '12px 20px' }}>
          Fêmeas na fazenda com 3 meses ou mais que ainda não completaram 8, sem dose registrada. Só entra quem tem data de nascimento.
          Conta a vacina marcada como contra brucelose em <Link to="/sanidade">Vacinas e remédios</Link>.
        </p>
      )}
      {rows.length > 0
        ? (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(animal) => animal.animalId}
            onOpen={(animal) => navigate(`/rebanho/${animal.animalId}`)}
            searchable={false}
            noun={['animal', 'animais']}
          />
        )
        : filtered
          ? <Empty title={query ? `Nenhum animal com “${query}”` : 'Nenhum animal com esse filtro'} action={<Button onClick={clear}>{query ? 'Limpar busca e filtros' : 'Limpar filtros'}</Button>} />
          : (
            <Empty title="Nenhum animal no rebanho" action={<Button onClick={() => setParam('situacao', 'fora')}>Ver quem saiu</Button>}>
              Os animais cadastrados já saíram do rebanho.
            </Empty>
          )}
    </>
  );
}

function tableColumns(paddocks: Paddock[] | undefined): Column<Animal>[] {
  const names = new Map(paddocks?.map((paddock) => [paddock.id, paddock.name]));
  const paddockName = (animal: Animal) => {
    if (!animal.paddockId) return 'Sem pasto';
    return names.get(animal.paddockId) ?? (paddocks ? 'Outro pasto' : NONE);
  };
  const numeric = (value: Animal['lastWeightKg']) => value === null ? null : Number(value);

  return [
    {
      id: 'tag',
      label: 'Brinco',
      render: (a) => <EarTag number={a.visualTagNumber} size={40} />,
      sort: (a) => a.visualTagNumber,
      search: (a) => [a.rfidCode, a.secondaryRfidCode, a.officialAnimalId].filter(Boolean).join(' '),
    },
    {
      id: 'animal',
      label: 'Animal',
      render: (a) => [
        a.sex === 'F' ? 'Fêmea' : 'Macho',
        a.breedCode && label(BREEDS, a.breedCode),
        a.birthDate && age(a.birthDate),
      ].filter(Boolean).join(', '),
    },
    {
      id: 'phase',
      minor: true,
      label: 'Fase',
      render: (a) => phase(a) ?? <span className="soft">Não informada</span>,
      // Ordena pela idade da fase, não pelo nome.
      sort: (a) => { const stage = phaseOf(a); return stage ? PHASES.indexOf(stage) : null; },
    },
    { id: 'status', label: 'Situação', search: statusWords, render: (a) => <StatusBadges animal={a} /> },
    { id: 'paddock', label: 'Pasto', render: paddockName, sort: (a) => a.paddockId ? names.get(a.paddockId) ?? null : null },
    { id: 'lot', minor: true, label: 'Lote', render: (a) => a.herdLot || NONE, sort: (a) => a.herdLot || null },
    {
      id: 'weight',
      label: 'Peso',
      numeric: true,
      render: (a) => (
        <>
          {kg(a.lastWeightKg)}
          {a.lastWeightKg !== null && a.lastWeightAt && <div className="soft small">{ago(a.lastWeightAt)}</div>}
        </>
      ),
      sort: (a) => numeric(a.lastWeightKg),
    },
    { id: 'gmd', minor: true, label: 'Ganho por dia', numeric: true, render: (a) => kg(a.gmdKgDay, 2), sort: (a) => numeric(a.gmdKgDay) },
    { id: 'chip', minor: true, label: 'Chip', render: (a) => <span className="mono nowrap">{a.rfidCode || NONE}</span> },
  ];
}

type BirthType = 'BORN_ON_PROPERTY' | 'PURCHASED' | 'IMPORTED_RECORD';

function RegisterDialog({ animals, onClose }: { animals: Animal[]; onClose: () => void }) {
  const toast = useToast();
  const { allows } = useAuth();
  const [animalId] = useState(() => uuidv7());
  const [tag, setTag] = useState('');
  const [sex, setSex] = useState<'F' | 'M' | ''>('');
  const [birthType, setBirthType] = useState<BirthType>('BORN_ON_PROPERTY');
  const [birthDate, setBirthDate] = useState('');
  const [breed, setBreed] = useState('');
  const [rfid, setRfid] = useState('');
  const [second, setSecond] = useState('');
  const [official, setOfficial] = useState('');
  const [lot, setLot] = useState('');
  const [seller, setSeller] = useState('');
  // Quem não vê os parceiros só não escolhe o vendedor.
  const partners = usePartners().data ?? [];
  const [problem, setProblem] = useState('');
  const record = useRecord(() => {
    toast('Animal cadastrado');
    onClose();
  });

  const number = tag.trim();
  const repeated = !!number && animals.some((a) =>
    a.animalId !== animalId && inHerd(a) && a.visualTagNumber?.trim().toLowerCase() === number.toLowerCase());

  const submit = () => {
    if (record.isPending) return;
    const chip = rfid.trim();
    const chip2 = second.replace(/\s/g, '').toUpperCase();
    const officialNumber = official.trim();
    const herdLot = lot.trim();
    const invalid = !number ? 'Informe o número do brinco.'
      : !sex ? 'Escolha o sexo do animal.'
      : birthType === 'BORN_ON_PROPERTY' && !birthDate ? 'Informe a data de nascimento.'
      : birthDate > today() ? 'A data de nascimento não pode ser no futuro.'
      : chip && !/^\d{15}$/.test(chip) ? 'O chip tem exatamente 15 números.'
      : chip2 && !/^[0-9A-Z]{8,24}$/.test(chip2) ? 'O segundo chip tem de 8 a 24 letras e números.'
      : chip2 && !chip ? 'Informe o primeiro chip antes do segundo.'
      : chip2 && chip2 === chip ? 'O segundo chip não pode ser igual ao primeiro.'
      : officialNumber && !/^076\d{12}$/.test(officialNumber) ? 'O número oficial (PNIB) começa com 076 e tem 15 números: 076 e mais 12.'
      : '';
    setProblem(invalid);
    record.reset();
    if (invalid) return;
    record.mutate({
      eventType: 'REGISTER_ANIMAL',
      animalId,
      payload: {
        speciesCode: 'BOVINE',
        sex,
        birthType,
        ...(birthDate && { birthDate }),
        ...(birthType === 'PURCHASED' && seller && { sellerPartnerId: seller }),
        ...(breed && { breedCode: breed }),
        ...(officialNumber && { officialAnimalId: officialNumber }),
        ...(herdLot && { herdLot }),
        initialIdentifiers: [
          { type: 'VISUAL', visualTagNumber: number },
          ...(chip ? [{ type: 'RFID', rfidCode: chip }] : []),
          ...(chip2 ? [{ type: 'RFID_SECONDARY', rfidCode: chip2 }] : []),
        ],
      },
    });
  };

  const error = problem || (record.error ? messageOf(record.error) : '');

  return (
    <Dialog
      title="Cadastrar animal"
      onClose={onClose}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>Cadastrar animal</Button>
        </>
      )}
    >
      <div className="form">
        {error && <Notice tone="warn">{error}</Notice>}
        <Field label="Número do brinco">
          <input value={tag} onChange={(event) => setTag(event.target.value)} />
        </Field>
        {repeated && <Notice tone="warn">Já existe um animal no rebanho com o brinco {number}. Confira antes de cadastrar.</Notice>}
        <Choice label="Sexo" value={sex} onChange={setSex} options={[{ value: 'F', label: 'Fêmea' }, { value: 'M', label: 'Macho' }]} />
        <div className="form-row">
          <Field label="Origem">
            <select value={birthType} onChange={(event) => setBirthType(event.target.value as BirthType)}>
              <option value="BORN_ON_PROPERTY">Nasceu na propriedade</option>
              <option value="PURCHASED">Comprado</option>
              <option value="IMPORTED_RECORD">Registro trazido de fora</option>
            </select>
          </Field>
          <Field label="Data de nascimento" hint={birthType === 'BORN_ON_PROPERTY' ? undefined : 'Opcional'}>
            <input type="date" max={today()} value={birthDate} onChange={(event) => setBirthDate(event.target.value)} />
          </Field>
        </div>
        {birthType === 'PURCHASED' && partners.length > 0 && (
          <PickerField
            label="Comprado de (se quiser)" value={seller} onChange={setSeller}
            options={[{ value: '', label: 'Não informar' }, ...partners.map((partner) => ({ value: partner.id, label: partner.name }))]}
          />
        )}
        <div className="form-row">
          <Field label="Raça" hint="Opcional">
            <select value={breed} onChange={(event) => setBreed(event.target.value)}>
              <option value="">Não informar</option>
              {Object.entries(BREEDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
          <Field label="Lote" hint="Opcional">
            <input value={lot} onChange={(event) => setLot(event.target.value)} />
          </Field>
        </div>
        {allows('CHIP') && (<>
          <Field label="Número do chip" hint="Opcional, 15 números">
            <input className="mono" inputMode="numeric" value={rfid} onChange={(event) => setRfid(event.target.value)} />
          </Field>
          <Field label="Segundo chip" hint="Só se o brinco tiver dois">
            <input className="mono" maxLength={30} value={second} onChange={(event) => setSecond(event.target.value)} />
          </Field>
        </>)}
        <Field label="Número oficial" hint="Opcional. Começa com 076, 15 números no total">
          <input className="mono" inputMode="numeric" value={official} onChange={(event) => setOfficial(event.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
