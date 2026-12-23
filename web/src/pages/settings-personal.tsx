import { useQuery } from '@tanstack/react-query';
import { Lock, Minus, Plus, RotateCcw } from 'lucide-react';

import { get } from '../lib/api';
import { DEFAULTS, setAppearance, SIZE, useAppearance, type Ink, type Theme } from '../lib/appearance';
import { usePreferences } from '../lib/settings';
import { Truck } from '../ui/field-icons';
import { Badge, Button, Card, Choice, Empty, Field, Loaded, messageOf, Notice } from '../ui/kit';
import type { Page } from '../ui/sidebar';

const THEMES: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Escuro' },
  { value: 'system', label: 'Do aparelho' },
];

const INKS: { value: Ink; label: string }[] = [
  { value: 'padrao', label: 'Padrão' },
  { value: 'preto', label: 'Preto' },
  { value: 'mata', label: 'Verde-mata' },
  { value: 'marrom', label: 'Marrom' },
];

export function AppearancePart() {
  const { prefs, stored, unsent } = useAppearance();
  const { save } = usePreferences();
  // No tema escuro "Preto" vira branco: o nome segue o que a pessoa vê.
  const dark = document.documentElement.dataset.theme === 'dark';
  const resize = (size: number) => setAppearance({ size });
  const changed = (Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]).some((key) => prefs[key] !== DEFAULTS[key]);
  return (
    <div className="set-look">
      <div className="stack">
        {!stored && !!save.error && <Notice tone="warn">Não deu para guardar. A escolha vale até fechar esta aba.</Notice>}
        <Card title="Tema">
          <div className="themes" data-guia="ajustes-tema" role="radiogroup" aria-label="Tema">
            {THEMES.map(({ value, label }) => (
              <label key={value} className="theme">
                <input type="radio" name="theme" checked={prefs.theme === value} onChange={() => setAppearance({ theme: value })} />
                <span className="theme-screen">
                  <MiniScreen theme={value === 'dark' ? 'dark' : 'light'} />
                  {value === 'system' && <MiniScreen theme="dark" half />}
                </span>
                <strong>{label}</strong>
              </label>
            ))}
          </div>
        </Card>
        <Card title="Letra">
          <div className="options" data-guia="ajustes-aparencia">
            <div className="field">
              <span id="size-label">Tamanho: {prefs.size}</span>
              <div className="size-control">
                <Button icon={Minus} aria-label="Diminuir a letra" disabled={prefs.size <= SIZE.min} onClick={() => resize(prefs.size - 1)}>A</Button>
                <input type="range" aria-labelledby="size-label" min={SIZE.min} max={SIZE.max} step={1} value={prefs.size} onChange={(event) => resize(Number(event.target.value))} />
                <Button icon={Plus} aria-label="Aumentar a letra" disabled={prefs.size >= SIZE.max} onClick={() => resize(prefs.size + 1)}>A</Button>
              </div>
            </div>
            <div className="field">
              <span id="ink-label">Cor</span>
              <div className="inks" role="radiogroup" aria-labelledby="ink-label">
                {INKS.map(({ value, label }) => (
                  <label key={value} className={`ink ink-${value}`}>
                    <input type="radio" name="ink" checked={prefs.ink === value} onChange={() => setAppearance({ ink: value })} />
                    <b aria-hidden>Aa</b>
                    <span>{dark && value === 'preto' ? 'Branco' : label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        </Card>
      </div>
      <section className="card set-preview" aria-label="Prévia">
        <div className="set-road" aria-hidden>
          {/* Trocar a animação faz o caminhão passar de novo: é a própria demonstração. */}
          <i key={prefs.motion}><Truck size={46} /></i>
        </div>
        <div className="set-sample">
          <h3>Assim fica um título</h3>
          <p>Assim fica o texto das telas, do jeito que você vai ler todo dia.</p>
          <p className="soft small">E assim ficam as observações.</p>
          <div className="row"><Badge tone="ok">Em dia</Badge><Badge tone="warn">Precisa de você</Badge></div>
        </div>
        <div className="set-motion">
          <Choice
            label="Animações" value={prefs.motion} onChange={(motion) => setAppearance({ motion })}
            options={[{ value: 'normal', label: 'Normais' }, { value: 'menos', label: 'Paradas' }]}
          />
          <p className="soft small">Paradas: nada se mexe na tela. Ajuda quem se incomoda com movimento.</p>
        </div>
        <div className="set-reset">
          <span className="soft small" role="status">
            {save.isPending || (unsent && !save.error) ? 'Guardando na sua conta…'
              : save.error ? 'Vale só neste computador: não deu para guardar na sua conta.' : 'Guardado na sua conta'}
          </span>
          <Button icon={RotateCcw} disabled={!changed} onClick={() => setAppearance(DEFAULTS)}>Voltar ao padrão</Button>
        </div>
      </section>
    </div>
  );
}

/** A tela do painel em ponto pequeno, com as cores de verdade do tema. */
function MiniScreen({ theme, half }: { theme: 'light' | 'dark'; half?: boolean }) {
  return (
    <span className={`mini ${half ? 'half' : ''}`} data-theme={theme} aria-hidden>
      <span className="mini-side"><b /><i className="on" /><i /><i /><i /><i /></span>
      <span className="mini-page">
        <span className="mini-top"><b /><i /></span>
        <span className="mini-stats"><i /><i /><i /></span>
        <span className="mini-cards">
          <span><i /><i /><i /></span>
          <span className="mini-bars"><i /><i /><i /><i /><i /><i /></span>
        </span>
      </span>
    </span>
  );
}

/** As mais procuradas viram botão; o resto fica na lista. */
const COMMON = ['/', '/clientes', '/indicadores', '/rebanho', '/cocho', '/sanidade', '/embarques', '/viagens', '/avisos', '/gta', '/suporte', '/pessoas', '/auditoria'];

type Kind = { key: string; tone: 'urgent' | 'warn' | 'info'; title: string; detail: string };

export function StartPart({ pages, bell }: { pages: Page[]; bell: boolean }) {
  const { save, ...query } = usePreferences();
  return (
    <Loaded query={query}>
      {(preferences) => {
        const first = pages[0];
        const chosen = pages.find((page) => page.path === preferences.startPage) ?? first;
        const tiles = COMMON.flatMap((path) => pages.filter((page) => page.path === path)).slice(0, 8);
        const others = pages.filter((page) => !tiles.includes(page));
        const choose = (startPage: string) => save.mutate({ startPage });
        return (
          <div className="stack">
            {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
            <Card title="Quando você entra, o site abre em">
              <div className="stack">
                <div className="starts" role="radiogroup" aria-label="Página que abre primeiro">
                  {tiles.map((page) => (
                    <label key={page.path}>
                      <input type="radio" name="start" checked={chosen === page} onChange={() => choose(page.path)} />
                      <page.icon size={26} aria-hidden />
                      <span>{page.label}</span>
                    </label>
                  ))}
                </div>
                {others.length > 0 && (
                  <Field label="Outra página" className="start-other">
                    <select value={chosen && others.includes(chosen) ? chosen.path : ''} onChange={(event) => event.target.value && choose(event.target.value)}>
                      <option value="">Escolha na lista</option>
                      {others.map((page) => <option key={page.path} value={page.path}>{page.label}</option>)}
                    </select>
                  </Field>
                )}
              </div>
            </Card>
            {bell && <BellKinds muted={preferences.mutedAlerts ?? []} onChange={(mutedAlerts) => save.mutate({ mutedAlerts })} />}
          </div>
        );
      }}
    </Loaded>
  );
}

function BellKinds({ muted, onChange }: { muted: string[]; onChange: (muted: string[]) => void }) {
  const query = useQuery({
    queryKey: ['alert-kinds'],
    queryFn: async () => (await get<{ data: Kind[] }>('/alerts/kinds')).data,
  });
  return (
    <Card title="O que aparece no seu sino">
      <Loaded query={query}>
        {(kinds) => {
          if (kinds.length === 0) return <Empty title="Seu papel não recebe avisos" />;
          const free = kinds.filter((kind) => kind.tone !== 'urgent');
          const fixed = kinds.filter((kind) => kind.tone === 'urgent');
          return (
            <div className="stack">
              <p className="soft">O que você desligar sai do sino e da tela Avisos, e continua no Painel. Se um prazo já venceu, o aviso volta a aparecer.</p>
              <div className="kinds" data-guia="ajustes-sino">
                {free.map((kind) => (
                  <label key={kind.key} className="switch-row">
                    <span><strong>{kind.title}</strong><small>{kind.detail}</small></span>
                    <input
                      type="checkbox" role="switch" className="switch" checked={!muted.includes(kind.key)}
                      onChange={(event) => onChange(event.target.checked ? muted.filter((key) => key !== kind.key) : [...muted, kind.key])}
                    />
                  </label>
                ))}
              </div>
              {fixed.length > 0 && (
                <details className="kinds-fixed">
                  <summary><Lock size={17} aria-hidden />{fixed.length} avisos urgentes aparecem sempre</summary>
                  <ul>{fixed.map((kind) => <li key={kind.key}>{kind.title}</li>)}</ul>
                </details>
              )}
            </div>
          );
        }}
      </Loaded>
    </Card>
  );
}
