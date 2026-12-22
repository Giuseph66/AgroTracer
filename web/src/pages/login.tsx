import { useState } from 'react';

import { ApiError, send, session } from '../lib/api';
import { Button, EarTag, Field, messageOf, Notice } from '../ui/kit';

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  /** null = a conta ainda não pediu o código das duas etapas. */
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ tone: 'warn' | 'info'; text: string } | null>(null);

  const enter = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await send<{ accessToken: string }>('POST', '/auth/dev-login', {
        email: email.trim(), password, web: true, twoStepCode: code || undefined,
      });
      // Outra pessoa pode ter usado este navegador: começa sem fazenda nem suporte.
      session.close();
      session.open(result.accessToken);
      onDone();
    } catch (reason) {
      const { status, code: problem } = reason as ApiError;
      if (problem === 'ERR-AUTH-2STEP') {
        setCode('');
        setError({ tone: 'info', text: 'Abra o aplicativo de verificação e digite o código de 6 números.' });
      } else {
        const wrong = status === 401 && problem !== 'ERR-AUTH-2STEP-WRONG';
        setError({ tone: 'warn', text: wrong ? 'E-mail ou senha não conferem.' : messageOf(reason) });
      }
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <div className="login-art">
        <EarTag number="076" size={170} />
        <p>Do brinco ao embarque, tudo anotado.</p>
      </div>
      <div className="login-form">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void enter();
          }}
        >
          <div>
            <h1>Soberano</h1>
            <p className="soft" style={{ marginTop: 6 }}>Entre para cuidar da fazenda pelo computador.</p>
          </div>
          {error && <Notice tone={error.tone}>{error.text}</Notice>}
          <Field label="E-mail">
            <input
              type="email" autoComplete="username" required autoFocus value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setCode(null);
              }}
            />
          </Field>
          <Field label="Senha">
            <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          {code !== null && (
            <Field label="Código de verificação">
              <input
                className="mono" inputMode="numeric" autoComplete="one-time-code" required autoFocus
                pattern="\d{6}" title="6 números" value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </Field>
          )}
          <Button type="submit" variant="primary" busy={busy}>Entrar</Button>
          <p className="soft small">Esqueceu a senha? Quem administra a fazenda define uma nova em Pessoas.</p>
        </form>
      </div>
    </main>
  );
}
