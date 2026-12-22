import { useEffect, useRef, useState, useContext } from 'react';
import { parsePath, UNSAFE_NavigationContext, useLocation, type To } from 'react-router-dom';

/** Quem cuida do voltar agora. */
let onBack: ((event: PopStateEvent) => void) | null = null;
// O roteador também escuta o voltar, e quem se inscreve primeiro atende primeiro:
// o `app.tsx` importa este arquivo antes de o roteador existir.
window.addEventListener('popstate', (event) => onBack?.(event));

/**
 * Segura a saída da página enquanto houver mudança sem salvar. O `useBlocker`
 * só existe no roteador de dados; aqui o site usa o simples, então a guarda fica
 * no próprio navegador do roteador (links e `navigate`) e no voltar do aparelho.
 */
export function useLeaveGuard(active: boolean, inside: (path: string) => boolean) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const location = useLocation();
  const [asking, setAsking] = useState(false);
  /** A saída que espera resposta. */
  const pending = useRef<(() => void) | null>(null);
  /** Posição no histórico: diz quanto andar para desfazer o voltar. */
  const place = useRef<number | undefined>(undefined);
  const leaving = useRef(false);
  const isInside = useRef(inside);
  isInside.current = inside;
  useEffect(() => { place.current = (window.history.state as { idx?: number } | null)?.idx; }, [location]);

  useEffect(() => {
    if (!active) return;
    leaving.current = false;
    let undoing = false;
    const ask = (go: () => void) => {
      pending.current = go;
      setAsking(true);
    };
    const { push, replace } = navigator;
    const guard = (go: typeof push): typeof push => (to: To, ...rest) => {
      const path = (typeof to === 'string' ? parsePath(to) : to).pathname;
      if (leaving.current || !path || isInside.current(path)) go.call(navigator, to, ...rest);
      else ask(() => go.call(navigator, to, ...rest));
    };
    navigator.push = guard(push);
    navigator.replace = guard(replace);

    const back = (event: PopStateEvent) => {
      if (undoing) {
        undoing = false;
        event.stopImmediatePropagation();
        return;
      }
      const target = (event.state as { idx?: number } | null)?.idx;
      if (leaving.current || isInside.current(window.location.pathname) || target === undefined || place.current === undefined) return;
      event.stopImmediatePropagation();
      const steps = target - place.current;
      undoing = true;
      window.history.go(-steps);
      ask(() => window.history.go(steps));
    };
    const close = (event: BeforeUnloadEvent) => {
      if (!leaving.current) event.preventDefault();
    };
    onBack = back;
    window.addEventListener('beforeunload', close);
    return () => {
      navigator.push = push;
      navigator.replace = replace;
      onBack = null;
      window.removeEventListener('beforeunload', close);
      // Sair da conta ou do suporte tira a página do ar sem esperar resposta: a ida continua valendo.
      const go = pending.current;
      pending.current = null;
      go?.();
    };
  }, [active, navigator]);

  return {
    asking,
    stay: () => {
      pending.current = null;
      setAsking(false);
    },
    leave: () => {
      leaving.current = true;
      const go = pending.current;
      pending.current = null;
      setAsking(false);
      go?.();
    },
  };
}
