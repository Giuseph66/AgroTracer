/** Termos de uso, privacidade e segurança. O texto mora em `lib/terms.ts`. */
import './privacy.css';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { send } from '../lib/api';
import { date } from '../lib/format';
import { useList } from '../lib/queries';
import { inSupport } from '../lib/support';
import { useAuth } from '../lib/auth';
import { TERMS, TERMS_VERSION } from '../lib/terms';
import { Button, Card, messageOf, Notice, PageHead } from '../ui/kit';

export function TermsText() {
  return (
    <div className="terms">
      {TERMS.map((group) => (
        <section key={group.title}>
          <h2>{group.title}</h2>
          <div className="terms-parts">
            {group.parts.map((part) => (
              <Card key={part.title} title={part.title}>
                <ul>{part.lines.map((line) => <li key={line}>{line}</li>)}</ul>
              </Card>
            ))}
          </div>
        </section>
      ))}
      <p className="soft small">Versão de {date(TERMS_VERSION.slice(0, 10))}, a terceira. Este texto ainda vai passar pela revisão de um advogado.</p>
    </div>
  );
}

/** Para ler antes de entrar: não pede conta. */
export function PublicTermsPage() {
  return (
    <main className="page terms-public">
      <p><Link className="btn" to="/">Voltar para a entrada</Link></p>
      <h1>Termos de uso, privacidade e segurança</h1>
      <TermsText />
    </main>
  );
}

export function PrivacyPage() {
  const { user } = useAuth();
  const client = useQueryClient();
  const accepted = useList<{ version: string; acceptedAt: string } | null>(['terms'], '/me/terms');
  const accept = useMutation({
    mutationFn: () => send('POST', '/me/terms', { version: TERMS_VERSION, acceptedAt: new Date().toISOString() }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['terms'] }),
  });
  const done = accepted.data?.version === TERMS_VERSION;

  return (
    <>
      <PageHead title="Termos de uso, privacidade e segurança">
        O que você pode esperar do sistema, o que se espera de você e o que fica guardado.
      </PageHead>
      <div className="stack">
        <TermsText />
        {accept.error && <Notice tone="warn">{messageOf(accept.error)}</Notice>}
        {done ? <Notice tone="ok">Você marcou que leu em {date(accepted.data!.acceptedAt)}.</Notice>
          : accepted.data !== undefined && !inSupport(user) && (
            <div className="row"><Button variant="primary" busy={accept.isPending} onClick={() => accept.mutate()}>Li e entendi</Button></div>
          )}
      </div>
    </>
  );
}
