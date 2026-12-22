import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useParams } from 'react-router-dom';

import { ApiError, get } from '../lib/api';
import { date, plural } from '../lib/format';
import { BREEDS, label } from '../lib/labels';
import { Empty, Loaded, Notice } from '../ui/kit';

import './public-lot.css';

type PublicLot = {
  cutName: string;
  packagingDate: string;
  expiryDate: string | null;
  plantName: string | null;
  origins: string[];
  breeds: string[];
  ageMonths: { min: number; max: number } | null;
  animalCount: number;
  proof: 'ALL' | 'SOME' | 'NONE';
};

// A rede ainda é de teste: nada aqui é selo nem certificado.
const PROOF = {
  ALL: 'Os registros deste lote foram conferidos na nossa rede de registro, que ainda está em fase de testes.',
  SOME: 'Só parte dos registros deste lote já foi conferida na nossa rede de registro, que ainda está em fase de testes.',
  NONE: 'Os registros deste lote ainda não foram conferidos na nossa rede de registro.',
};

/** Aberta pelo QR da embalagem, sem entrar no sistema. */
export function PublicLotPage() {
  const { code = '' } = useParams();
  const query = useQuery({
    queryKey: ['public-lot', code],
    queryFn: async () => (await get<{ data: PublicLot }>(`/public/cut-lots/${encodeURIComponent(code)}`)).data,
  });
  useEffect(() => {
    document.title = 'Origem da carne · Soberano';
  }, []);
  const missing = query.error instanceof ApiError && query.error.status === 404;

  return (
    <main className="public-lot">
      <div className="public-lot-brand"><img src="/favicon.svg" alt="" /><strong>Soberano</strong></div>
      {missing
        ? <div className="card"><Empty title="Código não encontrado">Confira se o código foi lido inteiro e aponte a câmera de novo.</Empty></div>
        : <Loaded query={query}>{(lot) => <Lot lot={lot} />}</Loaded>}
    </main>
  );
}

function age({ min, max }: { min: number; max: number }) {
  return min === max ? plural(min, 'mês', 'meses') : `de ${min} a ${max} meses`;
}

function Lot({ lot }: { lot: PublicLot }) {
  const rows = [
    ['Embalado em', date(lot.packagingDate)],
    ['Válido até', lot.expiryDate && date(lot.expiryDate)],
    ['Onde foi preparado', lot.plantName],
    [lot.origins.length > 1 ? 'Cidades de origem do gado' : 'Cidade de origem do gado', lot.origins.join('; ')],
    [lot.breeds.length > 1 ? 'Raças' : 'Raça', lot.breeds.map((code) => label(BREEDS, code)).join(', ')],
    ['Idade aproximada no abate', lot.ageMonths && age(lot.ageMonths)],
    ['Animais neste lote', String(lot.animalCount)],
  ].filter((row): row is [string, string] => !!row[1]);
  return (
    <div className="stack">
      <div className="public-lot-head">
        <h1>{lot.cutName}</h1>
        <p>De onde veio esta carne</p>
      </div>
      <dl className="card">
        {rows.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}
      </dl>
      <Notice tone={lot.proof === 'ALL' ? 'ok' : 'info'}>{PROOF[lot.proof]}</Notice>
    </div>
  );
}
