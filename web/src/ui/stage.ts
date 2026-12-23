import { useLayoutEffect, useState } from 'react';

/** Mais estreito que isto é celular em pé. */
export const PHONE = 600;

/** Altura do chão a partir de baixo, em px: a cena e os bichos usam a mesma. */
export const groundOf = (width: number, height: number) => (width < PHONE ? 46 : Math.max(58, Math.min(110, height * 0.1)));

/** Tamanho da página de entrada e o que está sobre ela: nada do enfeite pode ficar cortado atrás do brinco. */
export function useStage() {
  const [stage, setStage] = useState({ w: 0, h: 0, left: 0, right: 0, bottom: 0, brand: 0 });
  useLayoutEffect(() => {
    const page = document.querySelector<HTMLElement>('.entrance')!;
    const tag = page.querySelector<HTMLElement>('.login-tag')!;
    const brand = page.querySelector<HTMLElement>('.login-brand')!;
    const measure = () => setStage({
      w: page.clientWidth, h: page.clientHeight,
      left: tag.offsetLeft, right: tag.offsetLeft + tag.offsetWidth, bottom: tag.offsetTop + tag.offsetHeight,
      brand: brand.offsetTop + brand.offsetHeight,
    });
    measure();
    const watch = new ResizeObserver(measure);
    for (const part of [page, tag, brand]) watch.observe(part);
    return () => watch.disconnect();
  }, []);
  return stage;
}
