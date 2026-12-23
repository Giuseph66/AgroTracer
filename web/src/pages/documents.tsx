import { Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { words } from '../lib/find';
import { plural } from '../lib/format';
import { usePageSearch } from '../lib/page-search';
import { DOCUMENT_CLASSES } from '../lib/labels';
import { useDocuments } from '../lib/queries';
import type { StoredDocument } from '../lib/types';
import { DocumentList, draftProblem, emptyDraft, NewDocumentFields, UPLOAD_ROLES, useStoreDocument } from '../ui/documents';
import { Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';

const PAGE = 30;

export function DocumentsPage() {
  const { allows, hasRole } = useAuth();
  const query = useDocuments();
  const [params, setParams] = useSearchParams();
  const [sending, setSending] = useState<{ previous?: StoredDocument } | null>(null);
  const type = params.get('tipo') ?? '';
  const canUpload = hasRole(...UPLOAD_ROLES) && allows('DOCUMENTS');

  const setType = (value: string) => setParams(value ? { tipo: value } : {}, { replace: true });

  return (
    <>
      <PageHead
        title="Documentos"
        actions={canUpload && <Button variant="primary" icon={Upload} onClick={() => setSending({})}>Enviar documento</Button>}
      >
        Atestados, guias, laudos, notas e fotos guardados da fazenda.
      </PageHead>
      <Card flush>
        <Loaded query={query}>{(all) => {
          if (all.length === 0) {
            return (
              <Empty title="Nenhum documento guardado">
                {canUpload ? 'Toque em Enviar documento e escolha um PDF ou uma foto.' : 'Quando alguém da fazenda enviar um arquivo, ele aparece aqui.'}
              </Empty>
            );
          }
          return (
            <>
              <div className="filters">
                <Field label="Tipo">
                  <select value={type} onChange={(event) => setType(event.target.value)}>
                    <option value="">Todos os tipos</option>
                    {Object.entries(DOCUMENT_CLASSES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </Field>
              </div>
              <Found
                all={all}
                type={type}
                onAllTypes={() => setType('')}
                extra={(document) => canUpload && !document.replaced && (
                  <Button small icon={Upload} onClick={() => setSending({ previous: document })}>Enviar versão nova</Button>
                )}
              />
            </>
          );
        }}</Loaded>
      </Card>
      {sending && <SendDialog previous={sending.previous} type={type} onClose={() => setSending(null)} />}
    </>
  );
}

function Found({ all, type, onAllTypes, extra }: {
  all: StoredDocument[];
  type: string;
  onAllTypes: () => void;
  extra: (document: StoredDocument) => ReactNode;
}) {
  const chosen = useMemo(() => all.filter((document) => !type || document.documentClass === type), [all, type]);
  const text = useCallback((document: StoredDocument) => words(
    document.title, document.number, document.issuer, document.fileName, DOCUMENT_CLASSES[document.documentClass],
    document.createdByName, ...document.links.map((link) => link.label),
  ), []);
  const { rows: found, query, clear } = usePageSearch(chosen, text);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [query, type]);
  if (found.length === 0) {
    return (
      <Empty
        title={query ? `Nenhum documento com “${query}”` : 'Nenhum documento desse tipo'}
        action={<Button onClick={() => { clear(); onAllTypes(); }}>{query ? 'Limpar busca e filtro' : 'Limpar filtro'}</Button>}
      />
    );
  }
  return (
    <>
      <DocumentList showLinks documents={found.slice(0, shown)} extra={extra} />
      <div className="pager">
        <span>{plural(found.length, 'documento', 'documentos')}</span>
        {found.length > shown && <Button small onClick={() => setShown(shown + PAGE)}>Mostrar mais</Button>}
      </div>
    </>
  );
}

function SendDialog({ previous, type, onClose }: { previous?: StoredDocument; type: string; onClose: () => void }) {
  const toast = useToast();
  const store = useStoreDocument();
  const [draft, setDraft] = useState(() => emptyDraft(previous?.documentClass ?? type, previous?.title));
  const [invalid, setInvalid] = useState('');

  const submit = () => {
    if (store.isPending) return;
    const problem = draftProblem(draft);
    setInvalid(problem);
    if (problem) return;
    store.mutate({ draft, previousVersionId: previous?.id }, {
      onSuccess: () => {
        toast(previous ? 'Versão nova guardada.' : 'Documento guardado.');
        onClose();
      },
    });
  };
  const action = previous ? 'Enviar versão nova' : 'Enviar documento';
  // Arquivo guardado não se apaga: não dá para "desistir" no meio do envio.
  const close = () => { if (!store.isPending) onClose(); };

  return (
    <Dialog
      title={action}
      onClose={close}
      onSubmit={submit}
      footer={(
        <>
          <Button disabled={store.isPending} onClick={close}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={store.isPending}>{action}</Button>
        </>
      )}
    >
      <div className="form">
        {(invalid || store.error) && <Notice tone="warn">{invalid || messageOf(store.error)}</Notice>}
        {previous && <p className="soft small">A versão nova fica presa ao mesmo que a anterior. O arquivo anterior continua guardado.</p>}
        <NewDocumentFields draft={draft} onChange={(value) => { setDraft(value); setInvalid(''); }} />
      </div>
    </Dialog>
  );
}
