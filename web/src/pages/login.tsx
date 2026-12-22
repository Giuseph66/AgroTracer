import { useState } from 'react';

import { send, session } from '../lib/api';
import { Button, EarTag, Field, messageOf, Notice } from '../ui/kit';

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const enter = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await send<{ accessToken: string }>('POST', '/auth/dev-login', { email: email.trim(), password, web: true });
      session.open(result.accessToken);
      onDone();
    } catch (reason) {
      const wrong = (reason as { status?: number }).status === 401;
      setError(wrong ? 'E-mail ou senha não conferem.' : messageOf(reason));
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
          {error && <Notice tone="warn">{error}</Notice>}
          <Field label="E-mail">
            <input type="email" autoComplete="username" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          <Field label="Senha">
            <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          <Button type="submit" variant="primary" busy={busy}>Entrar</Button>
          <p className="soft small">Esqueceu a senha? Quem administra a fazenda define uma nova em Pessoas.</p>
        </form>
      </div>
    </main>
  );
}
