import '../pages/login.css';

import type { ReactNode } from 'react';

import { FarmMap } from './farm-map';

/** Telas de antes de entrar: login, senha nova e acesso suspenso. */
export function Entrance({ className, children }: { className: string; children: ReactNode }) {
  return (
    <main className={`entrance`}>
      <FarmMap />
      <div className={className}>{children}</div>
    </main>
  );
}
