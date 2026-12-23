/**
 * Escolha de uma opção numa lista nossa, no lugar do `select` do navegador:
 * no celular abre pelo pé da tela, com alvos grandes.
 */
import './picker.css';

import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';

import { Dialog } from './kit';

export function Picker({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((option) => option.value === value)?.label ?? '';
  return (
    <>
      <button type="button" className="picker" aria-haspopup="dialog" aria-label={`${label}: ${chosen}`} onClick={() => setOpen(true)}>
        <span>{chosen}</span><ChevronDown size={18} aria-hidden />
      </button>
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)}>
          <ul className="picker-list">
            {options.map((option) => (
              <li key={option.value}>
                <button
                  type="button" aria-pressed={option.value === value}
                  onClick={() => { setOpen(false); if (option.value !== value) onChange(option.value); }}
                >
                  <span>{option.label}</span>
                  {option.value === value && <Check size={20} aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
