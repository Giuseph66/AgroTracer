import { ArrowBigUpDash } from 'lucide-react';
import { useState } from 'react';

import { ApiError, send, session } from '../lib/api';
import { recordTerms } from '../lib/terms';
import { Entrance } from '../ui/entrance';
import { Herd } from '../ui/herd';
import { Sunrise } from '../ui/sunrise';
import { Button, Field, messageOf, Notice, PasswordInput } from '../ui/kit';

/** Ombros do brinco: do pescoço do furo até a largura da placa. */
const SHOULDERS = 'M1.5 122V104C1.5 88 10 80 28 75L112 53C124 50 129 43 132 32L136 18C139 7 146 1.5 158 1.5H282C294 1.5 301 7 304 18L308 32C311 43 316 50 328 53L412 75C430 80 438.5 88 438.5 104V122';

/** No celular o foco automático abriria o teclado por cima da tela. */
const DESKTOP = window.matchMedia('(hover: hover) and (min-width: 901px)').matches;

function greeting() {
  const hour = new Date().getHours();
  return hour < 5 || hour >= 18 ? 'Boa noite' : hour < 12 ? 'Bom dia' : 'Boa tarde';
}

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  /** null = a conta ainda não pediu o código das duas etapas. */
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Quantas vezes foi recusado: a cada uma o brinco balança. */
  const [refused, setRefused] = useState(0);
  const [caps, setCaps] = useState(false);
  const [agreed, setAgreed] = useState(false);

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
      await recordTerms();
      onDone();
    } catch (reason) {
      const { status, code: problem } = reason as ApiError;
      if (problem === 'ERR-AUTH-2STEP') {
        setCode('');
      } else {
        const wrong = status === 401 && problem !== 'ERR-AUTH-2STEP-WRONG';
        setError(wrong ? 'E-mail ou senha não conferem.' : messageOf(reason));
        setRefused((times) => times + 1);
      }
      setBusy(false);
    }
  };

  const again = () => {
    setCode(null);
    setPassword('');
    setError(null);
  };

  return (
    <Entrance className="login">
      <Sunrise />
      <Herd />
      <header className="login-brand">
        <img src="/logos/soberano-simbolo.svg" width={1116} height={1284} alt="" />
        <h1><img src="/logos/soberano-nome.svg" width={2590} height={270} alt="Soberano" /></h1>
        <p>Tecnologia em observabilidade e rastreamento animal</p>
      </header>
      <div className="login-tag" data-jolt={refused ? 1 + (refused % 2) : undefined}>
        <div className="login-plate">
          <svg viewBox="0 0 440 122" preserveAspectRatio="none" aria-hidden>
            <path d={`${SHOULDERS}Z`} />
            <path d={SHOULDERS} />
          </svg>
          <div className="login-body">
            <div className="login-hello">
              <h2>{code === null ? greeting() : 'Falta o código'}</h2>
              <p>{code === null ? 'Entre para cuidar da fazenda.' : 'Abra o aplicativo de verificação no celular e digite os 6 números.'}</p>
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy) void enter();
              }}
            >
              {error && <Notice tone="warn">{error}</Notice>}
              {code === null ? (
                <>
                  <Field label="E-mail">
                    <input
                      type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
                      required autoFocus={DESKTOP} value={email} onChange={(event) => setEmail(event.target.value)}
                    />
                  </Field>
                  <div>
                    <Field label="Senha">
                      <PasswordInput
                        autoComplete="current-password" required value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        onKeyUp={(event) => setCaps(event.getModifierState('CapsLock'))}
                        onBlur={() => setCaps(false)}
                      />
                    </Field>
                    {caps && <p className="login-caps" role="status"><ArrowBigUpDash size={18} aria-hidden />As maiúsculas estão ligadas.</p>}
                  </div>
                </>
              ) : (
                <Field label="Código de verificação" className="login-code">
                  <input
                    className="mono" inputMode="numeric" autoComplete="one-time-code" required autoFocus
                    pattern="\d{6}" title="6 números" value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                </Field>
              )}
              <label className="check">
                <input type="checkbox" required checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
                <span>Li e concordo com os <a href="/termos" target="_blank" rel="noreferrer">Termos de uso, privacidade e segurança</a>.</span>
              </label>
              <Button type="submit" variant="primary" busy={busy}>Entrar</Button>
              {code !== null && <Button variant="quiet" onClick={again}>Usar outra conta</Button>}
            </form>
            {code === null && (
              <details className="login-help">
                <summary>Não consigo entrar</summary>
                <p>Esqueceu a senha? Quem administra a fazenda cria uma nova em Pessoas.</p>
                <p>Recebeu só um código de 8 números? Ele entra pelo aplicativo do celular, não por aqui.</p>
              </details>
            )}
          </div>
        </div>
      </div>
    </Entrance>
  );
}
