import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { CircleAlert, CircleCheck, Eye, EyeOff, Info, LoaderCircle, WifiOff, X, type LucideIcon } from 'lucide-react';

import { ApiError } from '../lib/api';

export type Tone = 'ok' | 'warn' | 'info' | 'tag' | 'plain';

/** O brinco: identidade do animal em qualquer tela. */
export function EarTag({ number, size = 44 }: { number: string | null | undefined; size?: number }) {
  const text = number || '—';
  const fontSize = text.length <= 3 ? 30 : text.length <= 4 ? 25 : text.length <= 6 ? 17 : 12;
  return (
    <svg className="tag" width={size} height={size * 1.12} viewBox="0 0 80 90" role="img" aria-label={number ? `Brinco ${number}` : 'Sem brinco'}>
      <path d="M27 3h26l5 16 15 8a7 7 0 0 1 4 6v46a8 8 0 0 1-8 8H11a8 8 0 0 1-8-8V33a7 7 0 0 1 4-6l15-8z" fill="#f2b90d" stroke="#c79104" strokeWidth="2.5" />
      <circle cx="40" cy="15" r="5.5" fill="#1a2e1d" />
      <text x="40" y={57 + fontSize * 0.36} textAnchor="middle" fontSize={fontSize}>{text}</text>
    </svg>
  );
}

/** Iniciais da pessoa. O brinco é só de bicho. */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const words = name.replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const letters = ((words[0]?.[0] ?? name[0] ?? '?') + (words.length > 1 ? words.at(-1)![0] : '')).toUpperCase();
  return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>{letters}</span>;
}

export function PageHead({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · Soberano`;
  }, [title]);
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export function Card({ title, action, children, flush }: { title?: string; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="card">
      {title && (
        <div className="card-head">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {flush ? <div style={title ? { paddingTop: 12 } : undefined}>{children}</div> : <div className="card-body">{children}</div>}
    </section>
  );
}

export function Badge({ tone = 'plain', icon: Icon, children }: { tone?: Tone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={`badge ${tone}`}>
      {Icon && <Icon size={14} aria-hidden />}
      {children}
    </span>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'danger' | 'quiet';
  small?: boolean;
  busy?: boolean;
  icon?: LucideIcon;
};

export function Button({ variant, small, busy, icon: Icon, children, className = '', disabled, ...rest }: ButtonProps) {
  return (
    <button type="button" className={`btn ${variant ?? ''} ${small ? 'small' : ''} ${className}`} disabled={disabled || busy} {...rest}>
      {busy ? <LoaderCircle size={18} className="spin" aria-hidden /> : Icon && <Icon size={18} aria-hidden />}
      {children}
    </button>
  );
}

export function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`field ${className}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** Senha com o olho para conferir o que foi digitado. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  const name = shown ? 'Esconder a senha' : 'Mostrar a senha';
  return (
    <span className="reveal">
      <input {...props} type={shown ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" aria-label={name} title={name} onClick={() => setShown(!shown)}>
        {shown ? <EyeOff size={22} aria-hidden /> : <Eye size={22} aria-hidden />}
      </button>
    </span>
  );
}

/** Escolha única em botões grandes, para listas curtas. */
export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T | '';
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend style={{ fontWeight: 600, fontSize: 'calc(14px * var(--fs))', padding: 0, marginBottom: 5 }}>{label}</legend>
      <div className="choice">
        {options.map((option) => (
          <label key={option.value}>
            <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'ok'; children: ReactNode }) {
  const Icon = tone === 'warn' ? CircleAlert : tone === 'ok' ? CircleCheck : Info;
  return (
    <div className={`notice ${tone}`} role={tone === 'warn' ? 'alert' : undefined}>
      <Icon size={19} aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

type QueryLike<T> = { data?: T; error: unknown; isPending: boolean; refetch: () => unknown };

/**
 * Distingue carregando / sem conexão / erro / dado. Quem usa decide o que é
 * "vazio" — nunca preencher com exemplo (AGENTS §2.5.4).
 */
export function Loaded<T>({ query, children }: { query: QueryLike<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isPending) {
    return (
      <div className="skeleton" role="status" aria-label="Carregando">
        <i /><i style={{ width: '82%' }} /><i style={{ width: '64%' }} />
      </div>
    );
  }
  const offline = query.error instanceof ApiError && query.error.status === 0;
  if (query.error instanceof ApiError && query.error.code === 'ERR-AUTH-AREA') {
    return <Empty title="Fora do seu acesso">Seu papel não inclui esta parte. Quem muda isso é o administrador.</Empty>;
  }
  return (
    <div className="state" role="alert">
      {offline ? <WifiOff aria-hidden /> : <CircleAlert aria-hidden />}
      <strong>{offline ? 'Sem conexão' : 'Não foi possível carregar'}</strong>
      <p>{messageOf(query.error)}</p>
      <Button onClick={() => query.refetch()}>Tentar de novo</Button>
    </div>
  );
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Não foi possível concluir. Tente de novo.';
}

/** Janela sobre a página. `onSubmit` transforma o corpo em formulário. */
export function Dialog({ title, onClose, onSubmit, footer, wide, children }: {
  title: string;
  onClose: () => void;
  onSubmit?: () => void;
  footer?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const content = (
    <>
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <Button variant="quiet" small icon={X} onClick={onClose} aria-label="Fechar" />
      </div>
      <div className="dialog-body">{children}</div>
      {footer && <div className="dialog-foot">{footer}</div>}
    </>
  );
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // A lista de um seletor é outro diálogo aqui dentro: o Esc dela não fecha este.
        if (event.target !== event.currentTarget) return;
        // O React repassa o Esc da janela de dentro para a de fora.
        if (event.target !== ref.current) return;
        event.preventDefault();
        onClose();
      }}
    >
      {onSubmit ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {content}
        </form>
      ) : content}
    </dialog>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { id: T; label: string }[]; onChange: (id: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={tab.id === value} onClick={() => onChange(tab.id)}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/** Hash e TxID: sempre mono, encurtados na tela, inteiros no título. */
export function Code({ value, short = true }: { value: string | null | undefined; short?: boolean }) {
  if (!value) return <span className="soft">—</span>;
  return <span className="mono" title={value}>{short && value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value}</span>;
}

const ToastContext = createContext<(message: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);
  const next = useRef(0);
  const show = useCallback((message: string) => {
    const id = next.current++;
    setToasts((current) => [...current, { id, message }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 5000);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status">
        {toasts.map((toast) => (
          <div key={toast.id} className="toast"><CircleCheck size={20} aria-hidden />{toast.message}</div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
