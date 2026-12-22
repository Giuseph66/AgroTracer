import { Download, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { download } from '../lib/api';
import { inHerd } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { date, number, today } from '../lib/format';
import { useAnimals } from '../lib/queries';
import type { Animal } from '../lib/types';
import { Bars } from '../ui/charts';
import { Button, Card, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';

const PRINT = `@media print {
  .reports-downloads { display: none !important; }
}`;

export function ReportsPage() {
  const { can, user } = useAuth();
  const animals = useAnimals();
  return (
    <>
      <style>{PRINT}</style>
      <PageHead title="Relatórios">Arquivos para baixar e a situação da identificação do rebanho.</PageHead>
      <div className="stack">
        <div className="reports-downloads">
          {can('reports.export')
            ? <Downloads animals={animals} />
            : <Notice>Seu acesso não permite baixar arquivos. Peça a quem cuida da fazenda.</Notice>}
        </div>
        <Card
          title="Situação do rebanho para o PNIB"
          action={<span className="actions"><Button small icon={Printer} disabled={!animals.data?.some(inHerd)} onClick={() => window.print()}>Imprimir situação</Button></span>}
        >
          <Loaded query={animals}>{(list) => <Pnib animals={list.filter(inHerd)} property={user.propertyName} />}</Loaded>
        </Card>
      </div>
    </>
  );
}

const animalLabel = (animal: Animal) => animal.visualTagNumber
  ? `Brinco ${animal.visualTagNumber}`
  : animal.rfidCode ? `Chip ${animal.rfidCode}`
    : animal.officialAnimalId ? `Oficial ${animal.officialAnimalId}` : 'Animal sem identificação';

function Downloads({ animals }: { animals: ReturnType<typeof useAnimals> }) {
  const toast = useToast();
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const fetchFile = async (path: string, filename: string) => {
    setBusy(path);
    setError('');
    try {
      await download(path, filename);
      toast('Arquivo baixado.');
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy('');
    }
  };

  const animal = animals.data?.find((item) => item.animalId === chosen);
  const dossier = (extension: 'pdf' | 'json') => {
    const id = (animal!.visualTagNumber ?? animal!.animalId).replace(/[^\w-]+/g, '-');
    void fetchFile(`/reports/animals/${animal!.animalId}.${extension}`, `dossie-${id}.${extension}`);
  };

  return (
    <div className="stack">
      {error && <Notice tone="warn">{error}</Notice>}
      <div className="grid-2">
        <Card title="Planilha do rebanho">
          <div className="form">
            <p className="soft">Um animal por linha: brinco, chip, número oficial, peso, pasto e carência.</p>
            <div className="row">
              <Button variant="primary" icon={Download} busy={busy === '/reports/animals.csv'} onClick={() => void fetchFile('/reports/animals.csv', `rebanho-${today()}.csv`)}>
                Baixar planilha
              </Button>
            </div>
          </div>
        </Card>
        <Card title="Dossiê de um animal">
          <Loaded query={animals}>{(list) => list.length === 0
            ? <Empty title="Nenhum animal cadastrado">Quando o campo cadastrar um animal, escolha o brinco aqui.</Empty>
            : (
              <div className="form">
                <p className="soft">Os dados do animal e os registros dele, com o código de comprovação de cada um.</p>
                <Field label="Animal">
                  <select value={chosen} onChange={(event) => setChosen(event.target.value)}>
                    <option value="">Escolha pelo brinco</option>
                    {[...list]
                      .sort((a, b) => animalLabel(a).localeCompare(animalLabel(b), 'pt-BR', { numeric: true }))
                      .map((item) => <option key={item.animalId} value={item.animalId}>{animalLabel(item)}</option>)}
                  </select>
                </Field>
                <div className="row">
                  <Button variant="primary" icon={Download} disabled={!animal} busy={busy.endsWith('.pdf')} onClick={() => dossier('pdf')}>Baixar PDF</Button>
                  <Button icon={Download} disabled={!animal} busy={busy.endsWith('.json')} onClick={() => dossier('json')}>Baixar dados (JSON)</Button>
                </div>
              </div>
            )}
          </Loaded>
        </Card>
      </div>
    </div>
  );
}

function Pnib({ animals, property }: { animals: Animal[]; property: string }) {
  const total = animals.length;
  if (total === 0) return <Empty title="Nenhum animal no rebanho">Cadastre os animais no campo para ver a situação.</Empty>;
  const chip = animals.filter((animal) => animal.rfidCode).length;
  const official = animals.filter((animal) => animal.officialAnimalId).length;
  const neither = animals.filter((animal) => !animal.rfidCode && !animal.officialAnimalId).length;
  // Arredonda para baixo: 100% só quando não falta nenhum.
  const row = (text: string, value: number) => ({ label: `${text} (${number(Math.floor((value / total) * 100))}%)`, value });
  return (
    <div className="stack">
      <p>O PNIB torna obrigatória a identificação individual para movimentar bovinos, de forma progressiva, de 2027 a 2032.</p>
      <Bars rows={[
        row('No rebanho', total),
        row('Com chip', chip),
        row('Com número oficial', official),
        row('Sem chip e sem número oficial', neither),
      ]} />
      <div className="row">
        {total > chip && <Link to="/rebanho?situacao=sem-chip">Ver {number(total - chip)} sem chip</Link>}
        {total > official && <Link to="/rebanho?situacao=sem-oficial">Ver {number(total - official)} sem número oficial</Link>}
      </div>
      <p className="soft small">{property}, em {date(today())}.</p>
    </div>
  );
}
