/**
 * Motorista é uma pessoa só: o que Frota e Pessoas usam para contar a mesma
 * história, ligar um cadastro a uma pessoa e dar o código do aplicativo.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, MessageCircle } from 'lucide-react';
import { useRef, useState } from 'react';

import '../pages/fleet.css';

import { get, send } from '../lib/api';
import { dateTime, plural } from '../lib/format';
import { similarName } from '../lib/similar';
import type { Person } from '../lib/types';
import { Button, Dialog, Field, messageOf, Notice, useToast } from './kit';

export type UnlinkedDriver = {
  id: string;
  name: string;
  phone: string | null;
  autonomous: boolean;
  carrierName: string | null;
  active: boolean;
};

export type DriverPerson = Person & { driver: { id: string; name: string; active: boolean } | null };

export const drivesBy = (person: Person) => person.roles.includes('TRAN');
/** Com o papel de motorista e fora da frota. */
export const missingInFleet = (person: DriverPerson) => person.status === 'ACTIVE' && drivesBy(person) && !person.driver;

/** Cadastros ativos da frota sem ninguém no sistema. A chave começa em `drivers` para atualizar junto. */
export const useUnlinkedDrivers = (enabled: boolean) => useQuery({
  queryKey: ['drivers', 'unlinked'],
  enabled,
  queryFn: async () => (await get<{ data: UnlinkedDriver[] }>('/admin/drivers')).data,
});

function useRefresh() {
  const client = useQueryClient();
  return () => Promise.all(['drivers', 'people'].map((key) => client.invalidateQueries({ queryKey: [key] })));
}

/** A mesma frase nas duas telas, para os números baterem. */
export function driverCounts(total: number, linked: number) {
  return `${plural(total, 'motorista ativo', 'motoristas ativos')} na frota: ${linked} em Pessoas, ${total - linked} sem acesso ao aplicativo.`;
}

/** Cadastro da frota → pessoa. Quem não tem o papel Transportador passa a ter. */
export function LinkPersonDialog({ driver, people, onClose }: {
  driver: { id: string; name: string };
  people: DriverPerson[];
  onClose: () => void;
}) {
  const toast = useToast();
  const refresh = useRefresh();
  const free = people.filter((person) => person.status === 'ACTIVE' && !person.driver);
  const similar = free.filter((person) => similarName(person.name, driver.name));
  const taken = people.filter((person) => person.driver && similarName(person.name, driver.name));
  const [userId, setUserId] = useState('');
  const chosen = free.find((person) => person.id === userId);
  const save = useMutation({
    mutationFn: () => send('POST', `/admin/users/${userId}/driver`, { driverId: driver.id }),
    onSuccess: async () => {
      await refresh();
      toast('Motorista ligado à pessoa.');
      onClose();
    },
  });
  const option = (person: DriverPerson) => <option key={person.id} value={person.id}>{person.name}</option>;

  return (
    <Dialog
      title={`Ligar ${driver.name} a uma pessoa`}
      onClose={onClose}
      onSubmit={() => { if (userId && !save.isPending) save.mutate(); }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!userId}>Ligar pessoa</Button>
        </>
      )}
    >
      <div className="form">
        {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
        {taken.length > 0 && (
          <Notice tone="warn">
            {taken[0]!.name} já tem cadastro na frota. Se for a mesma pessoa, este cadastro está repetido: desative em Frota.
          </Notice>
        )}
        <Field label="Quem é" hint={free.length === 0 ? 'Todas as pessoas já têm cadastro na frota. Cadastre a pessoa em Pessoas.' : 'Confira antes: parecer o nome não quer dizer que é a mesma pessoa.'}>
          <select value={userId} onChange={(event) => setUserId(event.target.value)}>
            <option value="">Escolha</option>
            {similar.length > 0 && <optgroup label="Nome parecido">{similar.map(option)}</optgroup>}
            <optgroup label="Outras pessoas">{free.filter((person) => !similar.includes(person)).map(option)}</optgroup>
          </select>
        </Field>
        {chosen && !drivesBy(chosen) && (
          <Notice>{chosen.name} vai ganhar o papel Transportador e ver as próprias viagens.</Notice>
        )}
      </div>
    </Dialog>
  );
}

/** Pessoa → cadastro da frota: liga um que sobrou ou cria o dela. */
export function LinkRecordDialog({ person, drivers, onClose }: {
  person: DriverPerson;
  drivers: UnlinkedDriver[];
  onClose: () => void;
}) {
  const toast = useToast();
  const refresh = useRefresh();
  const similar = drivers.some((driver) => similarName(driver.name, person.name));
  // Havendo nome parecido, nada vem marcado: a pessoa decide.
  const [driverId, setDriverId] = useState(similar ? '' : 'new');
  const save = useMutation({
    mutationFn: () => send('POST', `/admin/users/${person.id}/driver`, driverId === 'new' ? {} : { driverId }),
    onSuccess: async () => {
      await refresh();
      toast('Cadastro da frota ligado.');
      onClose();
    },
  });

  return (
    <Dialog
      title={`${person.name} na frota`}
      onClose={onClose}
      onSubmit={() => { if (driverId && !save.isPending) save.mutate(); }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!driverId}>Salvar na frota</Button>
        </>
      )}
    >
      <div className="form">
        {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
        <RecordField name={person.name} drivers={drivers} value={driverId} onChange={setDriverId} />
      </div>
    </Dialog>
  );
}

export function RecordField({ name, drivers, value, onChange }: {
  name: string;
  drivers: UnlinkedDriver[];
  value: string;
  onChange: (value: string) => void;
}) {
  const similar = drivers.filter((driver) => similarName(driver.name, name));
  const option = (driver: UnlinkedDriver) => (
    <option key={driver.id} value={driver.id}>{driver.name}{driver.carrierName ? ` (${driver.carrierName})` : ''}</option>
  );
  return (
    <Field
      label="Já está na frota?"
      hint={similar.length ? 'Há cadastro com nome parecido. Escolha se é a mesma pessoa.' : 'Motorista sem acesso pode ser esta pessoa.'}
    >
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {similar.length > 0 && <option value="">Escolha</option>}
        <option value="new">Não, criar cadastro novo</option>
        {similar.length > 0 && <optgroup label="Nome parecido">{similar.map(option)}</optgroup>}
        {drivers.length > similar.length && (
          <optgroup label="Outros cadastros sem acesso">{drivers.filter((driver) => !similar.includes(driver)).map(option)}</optgroup>
        )}
      </select>
    </Field>
  );
}

type Code = { code: string; expiresAt: string };
type Target = { id: string; name: string; phone: string | null };

/**
 * Código de entrada do motorista no aplicativo. É uma credencial: vive só neste
 * estado. Cada pedido cancela o anterior, por isso parte sempre de um clique.
 */
export function useDriverAccess(people: DriverPerson[] | undefined) {
  const refresh = useRefresh();
  const [access, setAccess] = useState<{ driver: Target; code?: Code; error?: string; ask?: DriverPerson[] } | null>(null);
  const [linking, setLinking] = useState<Target | null>(null);
  const request = useRef(0);

  const generate = async (driver: Target) => {
    const current = ++request.current;
    setAccess({ driver });
    try {
      const result = await send<{ data: Code }>('POST', `/registry/drivers/${driver.id}/access`);
      if (current === request.current) setAccess({ driver, code: result.data });
    } catch (error) {
      if (current === request.current) setAccess({ driver, error: messageOf(error) });
    }
    // Mesmo com erro a pessoa pode ter sido criada.
    void refresh();
  };

  /** Sem pessoa ainda: havendo nome parecido em Pessoas, pergunta antes de criar outra. */
  const give = (driver: Target, linked: boolean) => {
    const ask = linked ? [] : (people ?? []).filter((person) => person.status === 'ACTIVE' && !person.driver && similarName(person.name, driver.name));
    if (ask.length === 0) void generate(driver);
    else setAccess({ driver, ask });
  };

  const close = () => {
    request.current++;
    setAccess(null);
  };

  const dialogs = (
    <>
      {access?.ask && (
        <Dialog
          title={`Já existe alguém parecido com ${access.driver.name}`}
          onClose={close}
          footer={(
            <>
              <Button onClick={() => void generate(access.driver)}>É outra pessoa</Button>
              <Button variant="primary" onClick={() => { setLinking(access.driver); close(); }}>É a mesma, ligar</Button>
            </>
          )}
        >
          <p>Em Pessoas há {access.ask.map((person) => person.name).join(', ')}. Criar outra vez deixaria a mesma pessoa em dobro.</p>
        </Dialog>
      )}
      {access && !access.ask && <CodeDialog {...access} onClose={close} onRetry={() => void generate(access.driver)} />}
      {linking && people && <LinkPersonDialog driver={linking} people={people} onClose={() => setLinking(null)} />}
    </>
  );
  return { give, dialogs };
}

/** Código para entregar na mão ou pelo WhatsApp. */
function CodeDialog({ driver, code, error, onClose, onRetry }: {
  driver: Target; code?: Code; error?: string; onClose: () => void; onRetry: () => void;
}) {
  const [copied, setCopied] = useState('');
  const grouped = code ? `${code.code.slice(0, 4)} ${code.code.slice(4)}` : '';
  const digits = (driver.phone ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  // Abre a conversa com o texto pronto; quem envia é a pessoa que clicou.
  const whatsapp = code && /^[1-9]\d{9,10}$/.test(digits) && `https://wa.me/55${digits}?text=${encodeURIComponent(
    `${driver.name}, este é o seu código do Soberano: ${grouped}\nBaixe o aplicativo Soberano, na entrada toque no caminhão e digite o código.\nVale uma vez só, até ${dateTime(code.expiresAt)}. Não passe para ninguém.`,
  )}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code!.code);
      setCopied('Código copiado.');
    } catch {
      setCopied('Não deu para copiar. Anote os números.');
    }
  };

  return (
    <Dialog
      title={`Aplicativo de ${driver.name}`}
      onClose={onClose}
      footer={code && (
        <>
          {whatsapp && (
            <a className="btn" href={whatsapp} target="_blank" rel="noreferrer">
              <MessageCircle size={18} aria-hidden />Mandar no WhatsApp
            </a>
          )}
          <Button icon={Copy} onClick={() => void copy()}>Copiar</Button>
          <Button variant="primary" onClick={onClose}>Fechar código</Button>
        </>
      )}
    >
      {error && (
        <div className="stack">
          <Notice tone="warn">{error}</Notice>
          <div className="row"><Button onClick={onRetry}>Tentar de novo</Button></div>
        </div>
      )}
      {!code && !error && <p className="soft" role="status">Gerando o código…</p>}
      {code && (
        <div className="stack">
          <p className="fleet-code" aria-label={`Código ${grouped.split('').join(' ')}`}>
            {grouped.split(' ').map((half, index) => <span key={index} aria-hidden>{half}</span>)}
          </p>
          <ol className="fleet-steps">
            <li>Baixe o aplicativo Soberano.</li>
            <li>Na entrada, toque no caminhão.</li>
            <li>Digite este código.</li>
          </ol>
          <Notice>Vale uma vez só, até {dateTime(code.expiresAt)}. Gerar outro código cancela este.</Notice>
          {!whatsapp && <p className="soft small">Para mandar pelo WhatsApp, coloque o telefone com DDD no cadastro.</p>}
          {copied && <p className="soft small" role="status">{copied}</p>}
        </div>
      )}
    </Dialog>
  );
}
