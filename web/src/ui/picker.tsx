/**
 * Escolha de uma opção numa lista nossa, no lugar do `select` do navegador.
 * No computador a lista se abre junto do botão; no celular sobe pelo pé da
 * tela, com alvos grandes.
 */
import './picker.css';

import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { Dialog } from './kit';

export function Picker({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  /** Fechado, junto do botão (computador) ou pelo pé da tela (celular). */
  const [open, setOpen] = useState<'drop' | 'sheet' | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const drop = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const chosen = options.find((option) => option.value === value)?.label ?? '';

  const close = () => {
    setOpen(null);
    button.current?.focus();
  };

  useEffect(() => {
    if (open !== 'drop') return;
    root.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    // Dentro de uma janela que rola, a lista pode nascer abaixo do que se vê.
    drop.current?.scrollIntoView({ block: 'nearest' });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const keys = (event: KeyboardEvent) => {
    if (open !== 'drop') return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...root.current!.querySelectorAll<HTMLElement>('.picker-list button')];
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
  };

  const list = (
    <ul className="picker-list">
      {options.map((option) => (
        <li key={option.value}>
          <button
            type="button" aria-pressed={option.value === value}
            onClick={() => { close(); if (option.value !== value) onChange(option.value); }}
          >
            <span>{option.label}</span>
            {option.value === value && <Check size={20} aria-hidden />}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div
      ref={root} className="picker-wrap" onKeyDown={keys}
      // Saiu pelo teclado: a lista não fica aberta para trás.
      onBlur={(event) => { if (open === 'drop' && event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(null); }}
    >
      <button
        ref={button} type="button" className="picker" aria-expanded={!!open} aria-label={`${label}: ${chosen}`}
        onClick={() => setOpen(open ? null : window.matchMedia('(min-width: 961px)').matches ? 'drop' : 'sheet')}
      >
        <span>{chosen}</span><ChevronDown size={18} aria-hidden />
      </button>
      {open === 'drop' && <div ref={drop} className="picker-drop" role="group" aria-label={label}>{list}</div>}
      {open === 'sheet' && <Dialog title={label} onClose={close}>{list}</Dialog>}
    </div>
  );
}

/** Seletor com o nome em cima, para a fileira de filtros. Não usa `label`: o toque no nome abriria a lista. */
export function PickerField(props: Parameters<typeof Picker>[0]) {
  return (
    <div className="field">
      <span>{props.label}</span>
      <Picker {...props} />
    </div>
  );
}
