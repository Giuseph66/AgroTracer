/** Conversa com a API. Toda tela passa por aqui; nenhuma monta fetch própria. */

const TOKEN_KEY = 'soberano.token';
const PROPERTY_KEY = 'soberano.property';

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
  }
}

export const session = {
  token: () => localStorage.getItem(TOKEN_KEY),
  property: () => localStorage.getItem(PROPERTY_KEY),
  open(token: string) {
    localStorage.setItem(TOKEN_KEY, token);
  },
  setProperty(id: string) {
    localStorage.setItem(PROPERTY_KEY, id);
  },
  close() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(PROPERTY_KEY);
  },
};

/** O AuthProvider registra aqui o que fazer quando a sessão cai. */
let onExpired = () => {};
export function whenSessionExpires(handler: () => void) {
  onExpired = handler;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = session.token();
  const property = session.property();
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (token && property) headers.set('x-property-id', property);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');

  let response: Response;
  try {
    response = await fetch(`/v1${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Confira a internet e tente de novo.');
  }
  if (response.ok) return response;

  const body = await response.json().catch(() => ({}));
  if (response.status === 401 && token) onExpired();
  throw new ApiError(response.status, messageFor(response.status, body.message), body.code);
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

export async function send<T>(method: 'POST' | 'PATCH' | 'PUT', path: string, body?: unknown): Promise<T> {
  const response = await request(path, {
    method,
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
