import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, FileText, Paperclip, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { download, fileUrl, upload } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, NONE, number, today } from '../lib/format';
import { DOCUMENT_CLASSES, label as labelOf } from '../lib/labels';
import { useDocuments } from '../lib/queries';
import { useTerm } from '../lib/settings';
import { useRecord, type Fact } from '../lib/record';
import type { StoredDocument } from '../lib/types';
import '../pages/documents.css';
import { Badge, Button, Card, Choice, Dialog, Empty, Field, Loaded, messageOf, Notice, useToast, type Tone } from './kit';

type SubjectType = StoredDocument['links'][number]['subjectType'];

/** Papéis que a API deixa guardar arquivo. */
export const UPLOAD_ROLES = ['OPER', 'PROD', 'TECN', 'VETE', 'FRIG', 'ADMO'];
const MAX_BYTES = 8 * 1024 * 1024;
export const FILES = 'application/pdf,image/jpeg,image/png,image/webp';

export type Draft = {
  file: File | null;
  title: string;
  documentClass: string;
  number: string;
  issuer: string;
  issuedOn: string;
  validUntil: string;
};

export const emptyDraft = (documentClass = '', title = ''): Draft =>
  ({ file: null, title, documentClass, number: '', issuer: '', issuedOn: '', validUntil: '' });

export function draftProblem(draft: Draft): string {
  if (!draft.file) return 'Escolha o arquivo.';
  if (draft.file.size === 0) return 'Este arquivo está vazio. Escolha outro.';
  if (draft.file.size > MAX_BYTES) return 'O arquivo passa de 8 MB. Tire a foto em tamanho menor.';
  if (draft.title.trim().length < 2) return 'Escreva o nome do documento.';
  if (!draft.documentClass) return 'Escolha o tipo.';
  if (draft.issuedOn && draft.validUntil && draft.validUntil < draft.issuedOn) return 'A validade é anterior à data de emissão.';
  return '';
}

/** O que o arquivo escolhido já responde: nome e, se for XML, o tipo. */
export function describeFile(file: File, draft: Draft): Partial<Draft> {
  const xml = /\.xml$/i.test(file.name);
  const title = file.name.replace(/\.[^.]*$/, '').slice(0, 120);
  return {
    file,
    ...(xml && !draft.documentClass && { documentClass: 'INVOICE' }),
    // Arquivo de nota costuma vir com a chave no nome, e a chave traz CPF ou CNPJ.
    ...(!draft.title.trim() && { title: xml || /\d{11}/.test(title) ? 'Nota fiscal' : title }),
  };
}

/** Documentos presos a um registro, com as versões novas de cada um. */
export function attachedTo(all: StoredDocument[], subjectType: SubjectType, subjectId: string): StoredDocument[] {
  const next = new Map(all.map((document) => [document.previousVersionId, document]));
  const shown = new Set<StoredDocument>();
  for (const attached of all.filter((document) => linkedTo(document, subjectType, subjectId))) {
    for (let document: StoredDocument | undefined = attached; document; document = next.get(document.id)) shown.add(document);
  }
  return all.filter((document) => shown.has(document));
}

const linkedTo = (document: StoredDocument, subjectType: SubjectType, subjectId: string) =>
  document.links.some((link) => link.subjectType === subjectType && link.subjectId === subjectId);

export function useStoreDocument() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ draft, previousVersionId, shipmentId }: {
      draft: Draft; previousVersionId?: string;
      /** Arquivo de viagem na estrada entra mesmo com o plano vencido. */
      shipmentId?: string;
    }) => {
      const { file, ...fields } = draft;
      const params = Object.fromEntries(Object.entries({ ...fields, fileName: file!.name, previousVersionId: previousVersionId ?? '', shipmentId: shipmentId ?? '' })
        .filter(([, value]) => value)) as Record<string, string>;
      return (await upload<{ data: StoredDocument }>('/documents', file!, params)).data;
    },
    // Espera a lista nova: quem chamou já encontra o documento nela.
    onSuccess: () => client.invalidateQueries({ queryKey: ['documents'] }),
  });
}

/**
 * Campos do envio. Não desenha formulário próprio porque também vive dentro do
 * formulário de outras telas. `pending` impede salvar o de fora com um arquivo
 * escolhido e não guardado.
 */
export function NewDocumentFields({ draft, onChange, fixedClass, pending = '' }: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  fixedClass?: boolean;
  pending?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const set = (change: Partial<Draft>) => onChange({ ...draft, ...change });
  const invoice = !fixedClass || draft.documentClass === 'INVOICE';

  // Desistir de escolher o arquivo dispara "cancel", que fecharia a janela.
  useEffect(() => {
    const node = input.current!;
    const stop = (event: Event) => event.stopPropagation();
    node.addEventListener('cancel', stop);
    return () => node.removeEventListener('cancel', stop);
  }, []);
  useEffect(() => input.current?.setCustomValidity(draft.file ? pending : ''), [draft.file, pending]);

  return (
    <>
      <Field label="Arquivo" hint={invoice ? 'PDF, foto ou o XML da nota fiscal, até 8 MB.' : 'PDF ou foto, até 8 MB.'}>
        <input
          ref={input}
          type="file"
          accept={`${FILES}${invoice ? ',.xml,text/xml,application/xml' : ''}`}
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            set(file ? describeFile(file, draft) : { file });
          }}
        />
      </Field>
      <Field label="Nome do documento">
        <input value={draft.title} maxLength={120} onChange={(event) => set({ title: event.target.value })} autoComplete="off" />
      </Field>
      <div className="form-row">
        {!fixedClass && (
          <Field label="Tipo">
            <select value={draft.documentClass} onChange={(event) => set({ documentClass: event.target.value })}>
              <option value="">Escolha</option>
              {Object.entries(DOCUMENT_CLASSES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Número (se tiver)">
          <input value={draft.number} maxLength={60} onChange={(event) => set({ number: event.target.value })} autoComplete="off" />
        </Field>
      </div>
      <Field label="Quem emitiu (se souber)">
        <input value={draft.issuer} maxLength={120} onChange={(event) => set({ issuer: event.target.value })} autoComplete="off" />
      </Field>
      <div className="form-row">
        <Field label="Emitido em">
          <input type="date" value={draft.issuedOn} onChange={(event) => set({ issuedOn: event.target.value })} />
        </Field>
        <Field label="Vale até">
          <input type="date" value={draft.validUntil} onChange={(event) => set({ validUntil: event.target.value })} />
        </Field>
      </div>
    </>
  );
}

function validity(document: StoredDocument, days: number): { tone: Tone; text: string } | null {
  // Documento trocado não cobra validade: vale a versão nova.
  if (document.replaced) return { tone: 'plain', text: 'Tem versão nova' };
  const until = document.validUntil;
  if (!until) return null;
  const now = today();
  const soon = new Date(Date.parse(`${now}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  if (until < now) return { tone: 'warn', text: `Venceu em ${date(until)}` };
  if (until === now) return { tone: 'warn', text: 'Vence hoje' };
  if (until <= soon) return { tone: 'tag', text: `Vence em ${date(until)}` };
  return { tone: 'ok', text: `Vale até ${date(until)}` };
}

export function DownloadButton({ document, onError }: { document: StoredDocument; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    onError('');
    try {
      await download(`/documents/${document.id}/content`, document.fileName);
    } catch (error) {
      onError(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  return <Button small icon={Download} busy={busy} onClick={() => void save()}>Baixar</Button>;
}

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** O que o XML da nota diz. O arquivo em si nunca é desenhado na tela. */
export function InvoiceFacts({ invoice }: { invoice: NonNullable<StoredDocument['extracted']> }) {
  const facts: [string, ReactNode][] = [
    ['Número e série', `${invoice.number}, série ${invoice.series}`],
    ['Emitida em', date(invoice.issuedOn)],
    ['Para quem', invoice.recipientName ?? NONE],
    ['Cabeças', invoice.headCount === null ? 'A nota não conta por cabeça' : number(invoice.headCount)],
    ['Valor total', money.format(invoice.totalValue)],
    ...(invoice.accessKey ? [['Chave de acesso', <span className="mono small break" key="key">{invoice.accessKey}</span>] as [string, ReactNode]] : []),
  ];
  return (
    <>
      {!invoice.authorized && <Notice tone="warn">Este arquivo não traz a autorização da SEFAZ. Peça o XML autorizado a quem emitiu.</Notice>}
      <dl className="doc-facts">
        {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
    </>
  );
}

export function Viewer({ document, onClose }: { document: StoredDocument; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');

  const { extracted } = document;
  const written = document.mimeType === 'application/xml';

  useEffect(() => {
    if (written) return;
    let created = '';
    let closed = false;
    fileUrl(`/documents/${document.id}/content`).then((value) => {
      if (closed) return URL.revokeObjectURL(value);
      created = value;
      setUrl(value);
    }).catch((failure) => setError(messageOf(failure)));
    return () => {
      closed = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [document.id, written]);

  return (
    <Dialog
      wide
      title={document.title}
      onClose={onClose}
      footer={(
        <>
          <DownloadButton document={document} onError={setError} />
          <Button variant="primary" onClick={onClose}>Fechar documento</Button>
        </>
      )}
    >
      {error && <Notice tone="warn">{error}</Notice>}
      {written && (extracted ? <InvoiceFacts invoice={extracted} /> : <p>Baixe o arquivo para ler no programa de notas.</p>)}
      {!url && !error && !written && <p className="soft" role="status">Abrindo o arquivo…</p>}
      {url && (document.mimeType === 'application/pdf'
        ? (
          <>
            <iframe className="doc-view" src={url} title={document.title} />
            <p className="soft small">Se o PDF não aparecer aqui, toque em Baixar.</p>
          </>
        )
        : <img className="doc-photo" src={url} alt={document.title} />)}
    </Dialog>
  );
}

/** Lista de documentos, igual no cartão e na página. */
export function DocumentList({ documents, showLinks, extra }: {
  documents: StoredDocument[];
  showLinks?: boolean;
  extra?: (document: StoredDocument) => ReactNode;
}) {
  const term = useTerm('alerts.documentDays', 30);
  const [open, setOpen] = useState<StoredDocument | null>(null);
  const [error, setError] = useState('');
  return (
    <>
      {error && <div className="doc-error"><Notice tone="warn">{error}</Notice></div>}
      <ul className="doc-list">
        {documents.map((document) => {
          const state = validity(document, term);
          return (
            <li key={document.id}>
              <div className="doc-main">
                <strong className="break">{document.title}</strong>
                <div className="row">
                  <Badge icon={FileText}>{labelOf(DOCUMENT_CLASSES, document.documentClass)}</Badge>
                  {state && <Badge tone={state.tone}>{state.text}</Badge>}
                </div>
                <p className="soft small break">
                  {[
                    document.number && `Nº ${document.number}`,
                    document.issuer,
                    `guardado em ${date(document.createdAt)} por ${document.createdByName}`,
                  ].filter(Boolean).join(' · ')}
                </p>
                {showLinks && document.links.length > 0 && (
                  <p className="small doc-links">
                    <span className="soft">Preso a:</span>
                    {document.links.map((link) => {
                      const key = `${link.subjectType}:${link.subjectId}`;
                      if (link.subjectType === 'ANIMAL') return <Link key={key} to={`/rebanho/${link.subjectId}`}>{link.label}</Link>;
                      if (link.subjectType === 'SHIPMENT') return <Link key={key} to={`/embarques?pasta=${link.subjectId}`}>{link.label}</Link>;
                      return <span key={key}>{link.label}</span>;
                    })}
                  </p>
                )}
              </div>
              <div className="row">
                <Button small icon={Eye} onClick={() => setOpen(document)}>Abrir</Button>
                <DownloadButton document={document} onError={setError} />
                {extra?.(document)}
              </div>
            </li>
          );
        })}
      </ul>
      {open && <Viewer document={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Documentos presos a um animal, embarque ou fazenda, com botão de anexar. */
export function AttachedDocuments({ subjectType, subjectId, title = 'Documentos' }: {
  subjectType: SubjectType;
  subjectId: string;
  title?: string;
}) {
  const { canRecord, sees } = useAuth();
  const query = useDocuments();
  const [adding, setAdding] = useState(false);
  if (!sees('DOCUMENTS')) return null;

  return (
    <Card
      flush
      title={title}
      action={canRecord('DOCUMENT_ATTACHED') && query.data && (
        <Button small icon={Paperclip} onClick={() => setAdding(true)}>Anexar documento</Button>
      )}
    >
      <Loaded query={query}>{(all) => {
        const here = attachedTo(all, subjectType, subjectId);
        return (
          <>
            {here.length === 0
              ? <Empty title="Nenhum documento anexado">Atestados, guias, notas e fotos presos aqui aparecem nesta lista.</Empty>
              : <DocumentList documents={here} />}
            {adding && (
              <AttachDialog
                subjectType={subjectType}
                subjectId={subjectId}
                choices={all.filter((document) => !document.replaced && !linkedTo(document, subjectType, subjectId))}
                onClose={() => setAdding(false)}
              />
            )}
          </>
        );
      }}</Loaded>
    </Card>
  );
}

function AttachDialog({ subjectType, subjectId, choices, onClose }: {
  subjectType: SubjectType;
  subjectId: string;
  choices: StoredDocument[];
  onClose: () => void;
}) {
  const toast = useToast();
  const store = useStoreDocument();
  const record = useRecord(() => {
    toast('Documento anexado.');
    onClose();
  });
  const [mode, setMode] = useState<'stored' | 'new'>(choices.length ? 'stored' : 'new');
  const [chosen, setChosen] = useState('');
  const [draft, setDraft] = useState(emptyDraft);
  /** Já guardado nesta janela: tentar de novo só anexa, não envia outra vez. */
  const [uploaded, setUploaded] = useState<StoredDocument | null>(null);
  const [invalid, setInvalid] = useState('');

  const options = uploaded && !choices.some((document) => document.id === uploaded.id) ? [uploaded, ...choices] : choices;

  const busy = store.isPending || record.isPending;
  // Fechar no meio do envio não desfaz nada: o anexo seria gravado do mesmo jeito.
  const close = () => { if (!busy) onClose(); };

  const attach = (document: StoredDocument) => {
    const fact: Fact = {
      eventType: 'DOCUMENT_ATTACHED',
      ...(subjectType === 'ANIMAL' ? { animalId: subjectId } : { subjectId }),
      payload: {
        documentId: document.id, subjectType, subjectId,
        documentClass: document.documentClass, sha256: document.sha256,
      },
    };
    record.mutate(fact);
  };

  const submit = async () => {
    if (busy) return;
    record.reset();
    if (mode === 'stored') {
      const document = options.find((item) => item.id === chosen);
      setInvalid(document ? '' : 'Escolha o documento.');
      if (document) attach(document);
      return;
    }
    const problem = draftProblem(draft);
    setInvalid(problem);
    if (problem) return;
    let document: StoredDocument;
    try {
      document = await store.mutateAsync({ draft, shipmentId: subjectType === 'SHIPMENT' ? subjectId : undefined });
    } catch {
      return; // o erro aparece no topo, por store.error
    }
    setUploaded(document);
    setChosen(document.id);
    setMode('stored');
    setDraft(emptyDraft());
    attach(document);
  };

  const failure = invalid || (record.error && messageOf(record.error)) || (store.error && messageOf(store.error));

  return (
    <Dialog
      title="Anexar documento"
      onClose={close}
      onSubmit={() => void submit()}
      footer={(
        <>
          <Button disabled={busy} onClick={close}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={busy}>Anexar documento</Button>
        </>
      )}
    >
      <div className="form">
        {failure && <Notice tone="warn">{failure}</Notice>}
        {uploaded && record.error && <Notice>O arquivo já está guardado. Falta só anexar.</Notice>}
        {options.length > 0 && (
          <Choice
            label="Qual arquivo"
            value={mode}
            onChange={(value) => { setMode(value); setInvalid(''); store.reset(); }}
            options={[{ value: 'stored', label: 'Já guardado' }, { value: 'new', label: 'Enviar arquivo' }]}
          />
        )}
        {mode === 'stored'
          ? (
            <Field label="Documento">
              <select value={chosen} onChange={(event) => setChosen(event.target.value)}>
                <option value="">Escolha</option>
                {options.map((document) => <option key={document.id} value={document.id}>{optionText(document)}</option>)}
              </select>
            </Field>
          )
          : <NewDocumentFields draft={draft} onChange={(value) => { setDraft(value); setInvalid(''); }} />}
      </div>
    </Dialog>
  );
}

const optionText = (document: StoredDocument) =>
  `${document.title} (${labelOf(DOCUMENT_CLASSES, document.documentClass)}, ${date(document.createdAt)})`;

/** Campo de formulário: escolhe um documento guardado ou envia um novo. */
export function DocumentField({ label, documentClass, value, onChange, shipmentId }: {
  /** A viagem da guia ou do arquivo, quando houver. */
  shipmentId?: string;
  label: string;
  documentClass: StoredDocument['documentClass'];
  value: string | null;
  onChange: (documentId: string | null) => void;
}) {
  const { allows, hasRole, sees, writes } = useAuth();
  const query = useDocuments();
  const store = useStoreDocument();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [uploaded, setUploaded] = useState<StoredDocument | null>(null);
  const [error, setError] = useState('');

  const documents = query.data ?? [];
  const chosen = documents.find((document) => document.id === value) ?? (uploaded?.id === value ? uploaded : undefined);
  const options = documents.filter((document) => document.documentClass === documentClass && !document.replaced);

  const close = () => {
    setDraft(null);
    setError('');
    store.reset();
  };
  const keep = async () => {
    const problem = draftProblem(draft!);
    setError(problem);
    if (problem) return;
    try {
      const document = await store.mutateAsync({ draft: draft!, shipmentId });
      setUploaded(document);
      onChange(document.id);
      close();
    } catch (failure) {
      setError(messageOf(failure));
    }
  };
  // Enter aqui dentro não pode salvar o formulário de fora.
  const holdEnter = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.target as HTMLElement).matches('input, select')) event.preventDefault();
  };

  // Arquivo é sempre opcional nestes formulários: quem não alcança Documentos salva sem ele.
  if (!sees('DOCUMENTS')) return null;
  return (
    <div className="field doc-field" role="group" aria-label={label} onKeyDown={holdEnter}>
      <span>{label}</span>
      {error && <Notice tone="warn">{error}</Notice>}
      {value ? (
        <div className="row">
          <Badge tone="ok" icon={FileText}>{chosen?.title ?? 'Documento escolhido'}</Badge>
          {chosen && <DownloadButton document={chosen} onError={setError} />}
          <Button small onClick={() => onChange(null)}>Trocar documento</Button>
        </div>
      ) : draft ? (
        <div className="form doc-new">
          <NewDocumentFields
            fixedClass
            draft={draft}
            onChange={(value) => { setDraft(value); setError(''); }}
            pending="Toque em Guardar documento ou em Cancelar envio."
          />
          <div className="row">
            <Button variant="primary" icon={Upload} busy={store.isPending} onClick={() => void keep()}>Guardar documento</Button>
            <Button disabled={store.isPending} onClick={close}>Cancelar envio</Button>
          </div>
        </div>
      ) : (
        <>
          {options.length > 0 && (
            <select aria-label={`${label}: escolher guardado`} value="" onChange={(event) => onChange(event.target.value || null)}>
              <option value="">Escolher um já guardado</option>
              {options.map((document) => <option key={document.id} value={document.id}>{optionText(document)}</option>)}
            </select>
          )}
          {query.error && !query.data && <small>{messageOf(query.error)}</small>}
          {hasRole(...UPLOAD_ROLES) && writes('DOCUMENTS') && (allows('DOCUMENTS') || !!shipmentId) && (
            <div className="row">
              <Button icon={Upload} onClick={() => { setError(''); setDraft(emptyDraft(documentClass)); }}>Enviar arquivo</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
