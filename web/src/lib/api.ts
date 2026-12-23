/** Conversa com a API. Toda tela passa por aqui; nenhuma monta fetch própria. */

const TOKEN_KEY = 'soberano.token';
const PROPERTY_KEY = 'soberano.property';
// Acesso de suporte vale só nesta aba; a fazenda escolhida nele fica separada da conta normal.
const SUPPORT_KEY = 'soberano.support';
const SUPPORT_PROPERTY_KEY = 'soberano.support.property';

/** Endereço da API: vazio quando o site sai do mesmo servidor que ela. */
export const API_BASE = (import.meta.env?.VITE_API_URL ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
  }
}

export const session = {
  token: () => localStorage.getItem(TOKEN_KEY),
  support: () => sessionStorage.getItem(SUPPORT_KEY),
  property: () => session.support()
    ? sessionStorage.getItem(SUPPORT_PROPERTY_KEY)
    : localStorage.getItem(PROPERTY_KEY),
  open(token: string) {
    localStorage.setItem(TOKEN_KEY, token);
  },
  setProperty(id: string) {
    if (session.support()) sessionStorage.setItem(SUPPORT_PROPERTY_KEY, id);
    else localStorage.setItem(PROPERTY_KEY, id);
  },
  forgetProperty() {
    if (session.support()) sessionStorage.removeItem(SUPPORT_PROPERTY_KEY);
    else localStorage.removeItem(PROPERTY_KEY);
  },
  enterSupport(id: string) {
    sessionStorage.removeItem(SUPPORT_PROPERTY_KEY);
    sessionStorage.setItem(SUPPORT_KEY, id);
  },
  leaveSupport() {
    sessionStorage.removeItem(SUPPORT_KEY);
    sessionStorage.removeItem(SUPPORT_PROPERTY_KEY);
  },
  close() {
    session.leaveSupport();
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(PROPERTY_KEY);
  },
};

/** O AuthProvider registra aqui o que fazer quando a sessão, o suporte ou o cliente caem. */
let onExpired = () => {};
let onSupportEnded = () => {};
let onSuspended = (_message: string) => {};
export function whenSessionExpires(handler: () => void) {
  onExpired = handler;
}
export function whenSupportEnds(handler: () => void) {
  onSupportEnded = handler;
}
export function whenSuspended(handler: (message: string) => void) {
  onSuspended = handler;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = session.token();
  // A plataforma e a renovação da sessão são da própria pessoa, nunca do cliente.
  const own = path.startsWith('/platform/') || path === '/auth/refresh';
  const support = own ? null : session.support();
  const property = own ? null : session.property();
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (token && support) headers.set('x-support-session', support);
  if (token && property) headers.set('x-property-id', property);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');

  let response: Response;
  try {
    response = await fetch(`${API_BASE}/v1${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Confira a internet e tente de novo.');
  }
  if (response.ok) return response;

  const body = await response.json().catch(() => ({}));
  const message = messageFor(response.status, body.message);
  // Só vale para a sessão que fez o pedido: resposta atrasada não derruba a nova.
  if (token && token === session.token()) {
    if (response.status === 401) onExpired();
    else if (body.code === 'ERR-SUPPORT-ENDED' && support === session.support()) onSupportEnded();
    else if (body.code === 'ERR-ORG-SUSPENDED') onSuspended(message);
  }
  throw new ApiError(response.status, message, body.code);
}

function messageFor(status: number, message: unknown): string {
  const text = Array.isArray(message) ? message.join('; ') : message;
  if (status >= 500) return 'O servidor teve um problema. Tente de novo em instantes.';
  if (typeof text === 'string' && text && text !== 'Internal server error') {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  return 'Não foi possível concluir. Tente de novo.';
}

export async function get<T>(path: string): Promise<T> {
  return (await request(path)).json() as Promise<T>;
}

/** Resposta que não termina (tempo real): o token vai no cabeçalho, como nas outras. */
export const stream = (path: string, signal: AbortSignal) => request(path, { signal });

/** `leaving`: o pedido termina mesmo com a página fechando. */
export async function send<T>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown, leaving = false): Promise<T> {
  const response = await request(path, {
    method,
    keepalive: leaving,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json() as Promise<T>;
}

/** Envia um arquivo como bytes crus; os dados dele vão no endereço. */
export async function upload<T>(path: string, file: Blob, params: Record<string, string>): Promise<T> {
  const response = await request(`${path}?${new URLSearchParams(params)}`, {
    method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' },
  });
  return response.json() as Promise<T>;
}

/** Arquivo protegido por sessão, para mostrar na tela. Quem chama revoga a URL. */
export async function fileUrl(path: string): Promise<string> {
  return URL.createObjectURL(await (await request(path)).blob());
}

const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'application/xml': 'xml',
};

/** Baixa um arquivo protegido por sessão (link comum não leva o token). Nome sem extensão ganha a do tipo. */
export async function download(path: string, filename: string) {
  const blob = await (await request(path)).blob();
  const extension = EXTENSIONS[blob.type];
  saveBlob(blob, filename.includes('.') || !extension ? filename : `${filename}.${extension}`);
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
