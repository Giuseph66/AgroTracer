import './settings.css';

import { Minus, Plus, RotateCcw } from 'lucide-react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';

import { DEFAULTS, setAppearance, SIZE, useAppearance, type Ink, type Theme } from '../lib/appearance';
import { Badge, Button, Card, Choice, Notice, PageHead } from '../ui/kit';

const THEMES: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Escuro' },
  { value: 'system', label: 'Igual ao aparelho' },
];

const INKS: { value: Ink; label: string }[] = [
  { value: 'padrao', label: 'Padrão' },
  { value: 'preto', label: 'Preto' },
  { value: 'mata', label: 'Verde-mata' },
  { value: 'marrom', label: 'Marrom' },
];

export function SettingsPage() {
  // Endereço antigo das abas que viraram o perfil.
  const [params] = useSearchParams();
  if (params.has('aba')) return <Navigate to="/perfil" replace />;
  return (
    <>
      <PageHead title="Ajustes">Como o site aparece para você. Seus dados e sua senha ficam em <Link to="/perfil">Meu perfil</Link>.</PageHead>
      <div className="stack settings"><Appearance /></div>
    </>
  );
}

function Appearance() {
  const { prefs, stored } = useAppearance();
  const resize = (size: number) => setAppearance({ size });
  // No tema escuro "Preto" vira branco: o nome segue o que a pessoa vê.
  const dark = document.documentElement.dataset.theme === 'dark';
  return (
    <Card title="Aparência">
      <div className="options">
        <p className="soft">Vale só neste navegador.</p>
        {!stored && <Notice tone="warn">O navegador não deixou guardar. A escolha vale até fechar esta aba.</Notice>}
        <div className="field">
          <span id="size-label">Tamanho da letra: {prefs.size}</span>
          <div className="size-control">
            <Button icon={Minus} aria-label="Diminuir a letra" disabled={prefs.size <= SIZE.min} onClick={() => resize(prefs.size - 1)}>A</Button>
            <input type="range" aria-labelledby="size-label" min={SIZE.min} max={SIZE.max} step={1} value={prefs.size} onChange={(event) => resize(Number(event.target.value))} />
            <Button icon={Plus} aria-label="Aumentar a letra" disabled={prefs.size >= SIZE.max} onClick={() => resize(prefs.size + 1)}>A</Button>
          </div>
        </div>
        <Choice label="Cor da letra" value={prefs.ink} onChange={(ink) => setAppearance({ ink })} options={dark ? INKS.map((ink) => ink.value === 'preto' ? { ...ink, label: 'Branco' } : ink) : INKS} />
        <Choice label="Tema" value={prefs.theme} onChange={(theme) => setAppearance({ theme })} options={THEMES} />
        <div className="preview" aria-label="Prévia" role="group">
          <h2>Assim fica um título</h2>
          <p>Assim fica o texto das telas.</p>
          <p className="soft small">E assim ficam as observações.</p>
          <Badge tone="ok">Situação em dia</Badge>
        </div>
        <div>
          <Button icon={RotateCcw} onClick={() => setAppearance(DEFAULTS)}>Voltar ao padrão</Button>
        </div>
      </div>
    </Card>
  );
}
