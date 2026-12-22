/** Acha na tela o que uma parada do passeio aponta. */
import { plain } from '../lib/text';
import type { Stop } from './content';

const visible = (element: Element) => {
  const box = element.getBoundingClientRect();
  return box.width > 1 && box.height > 1 && !element.closest('[inert], dialog, [hidden]') && getComputedStyle(element).visibility !== 'hidden';
};

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const says = (element: Element | null, text: string) => plain(element?.textContent ?? '').startsWith(plain(text));

function candidates(target: string): HTMLElement[] {
  const [, kind, name] = /^(guia|botao|card|campo):(.+)$/.exec(target) ?? [];
  if (!kind || !name) return all(target);
  if (kind === 'guia') return all(`[data-guia="${name}"]`);
  if (kind === 'botao') return all('.page button, .page a.btn').filter((element) => says(element, name));
  if (kind === 'card') return all('.page .card').filter((element) => says(element.querySelector('h2'), name));
  return all('.page .field').filter((element) => says(element.querySelector('span'), name));
}

export function findTarget(stop: Stop): HTMLElement | null {
  for (const target of stop.on) {
    const found = candidates(target).find(visible);
    if (found) return found;
  }
  return null;
}

export const pageLoading = () => document.querySelector('.page .skeleton') !== null || !document.querySelector('.page h1');
