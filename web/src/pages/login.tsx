import { ArrowBigUpDash } from 'lucide-react';
import { useState } from 'react';

import { ApiError, send, session } from '../lib/api';
import { recordTerms } from '../lib/terms';
import { Entrance } from '../ui/entrance';
import { Herd } from '../ui/herd';
import { Sunrise } from '../ui/sunrise';
import { Button, Field, messageOf, Notice, PasswordInput } from '../ui/kit';

/** Ombros do brinco: sobem da largura da placa, em curva, até o pescoço atrás da cabeça. */
const SHOULDERS = 'M1.5 90V76C1.5 62 9 55 24 50C80 34 130 40 160 2H280C310 40 360 34 416 50C431 55 438.5 62 438.5 76V90';

/** A cabeça redonda do brinco, com o pino preto que atravessa a orelha. */
function TagHead() {
  return (
    <svg className="login-head" viewBox="0 0 120 120" aria-hidden>
      <defs>
        <radialGradient id="head-face" cx="38%" cy="30%" r="80%">
          <stop offset="0" stopColor="#ffe070" />
          <stop offset="0.55" stopColor="#f7c11a" />
          <stop offset="1" stopColor="#cf970a" />
        </radialGradient>
        <radialGradient id="head-pin" cx="38%" cy="30%" r="80%">
          <stop offset="0" stopColor="#5a5d52" />
          <stop offset="1" stopColor="#10110b" />
        </radialGradient>
      </defs>
      <circle cx="60" cy="60" r="57" fill="url(#head-face)" stroke="#c79104" strokeWidth="3" />
      {/* degrau em volta do pino e a aba de travar */}
      <circle cx="60" cy="58" r="42" fill="url(#head-face)" stroke="#b98503" strokeWidth="2.5" />
      <path d="M19 74L45 101" fill="none" stroke="#b98503" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="61" cy="59" r="30" fill="url(#head-pin)" stroke="#8a6402" strokeWidth="3" />
      <circle cx="60" cy="58" r="20" fill="#15160f" stroke="#55584d" strokeWidth="3.5" />
      <path d="M60 58V41M60 58L45 67M60 58L75 67" stroke="#55584d" strokeWidth="5" />
      <circle cx="60" cy="58" r="7" fill="#05060a" stroke="#7d8072" strokeWidth="2" />
    </svg>
  );
}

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
        <TagHead />
        <div className="login-plate">
          <svg viewBox="0 0 440 90" preserveAspectRatio="none" aria-hidden>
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
