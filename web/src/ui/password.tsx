import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { send, session } from '../lib/api';
import { Button, Field, messageOf, Notice, useToast } from './kit';

/** Troca a própria senha. A sessão antiga cai na hora: a nova é guardada antes de mais nada. */
export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState('');
  const change = useMutation({
    mutationFn: async () => {
      const result = await send<{ data: { accessToken: string } }>('POST', '/auth/password', { currentPassword: current, newPassword: next });
      session.open(result.data.accessToken);
    },
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setAgain('');
      toast('Senha trocada');
      onDone?.();
    },
  });
  const error = problem || (change.error ? messageOf(change.error) : '');
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        if (change.isPending) return;
        const invalid = next.length < 8 ? 'A senha nova precisa de pelo menos 8 caracteres.'
          : next !== again ? 'As duas senhas novas estão diferentes.' : '';
        setProblem(invalid);
        change.reset();
        if (!invalid) change.mutate();
      }}
    >
      {error && <Notice tone="warn">{error}</Notice>}
      <Field label="Senha atual">
        <input type="password" required maxLength={200} autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
      </Field>
      <Field label="Senha nova" hint="Pelo menos 8 caracteres">
        <input type="password" required maxLength={200} autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} />
      </Field>
      <Field label="Repita a senha nova">
        <input type="password" required maxLength={200} autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} />
      </Field>
      <div>
        <Button type="submit" variant="primary" busy={change.isPending}>Trocar senha</Button>
      </div>
    </form>
  );
}
