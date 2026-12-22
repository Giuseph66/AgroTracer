import { Upload } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { plural } from '../lib/format';
import { DOCUMENT_CLASSES } from '../lib/labels';
import { useDocuments } from '../lib/queries';
import type { StoredDocument } from '../lib/types';
import { DocumentList, draftProblem, emptyDraft, NewDocumentFields, UPLOAD_ROLES, useStoreDocument } from '../ui/documents';
import { Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';

const PAGE = 30;
const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function DocumentsPage() {
  const { hasRole } = useAuth();
  const query = useDocuments();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [sending, setSending] = useState<{ previous?: StoredDocument } | null>(null);
  const type = params.get('tipo') ?? '';
  const canUpload = hasRole(...UPLOAD_ROLES);

  const setType = (value: string) => {
    setShown(PAGE);
    setParams(value ? { tipo: value } : {}, { replace: true });
  };
  const matches = (document: StoredDocument) =>
    (!type || document.documentClass === type) &&
    plain([document.title, document.number, document.issuer, document.fileName, ...document.links.map((link) => link.label)].join(' '))
      .includes(plain(search.trim()));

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
          const found = all.filter(matches);
          return (
            <>
              <div className="filters">
                <Field label="Tipo">
                  <select value={type} onChange={(event) => setType(event.target.value)}>
                    <option value="">Todos os tipos</option>
                    {Object.entries(DOCUMENT_CLASSES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </Field>
                <Field label="Procurar" className="grow">
                  <input
                    type="search"
                    value={search}
                    placeholder="Nome, número ou brinco"
                    onChange={(event) => { setSearch(event.target.value); setShown(PAGE); }}
                  />
                </Field>
              </div>
              {found.length === 0
                ? (
                  <Empty title="Nenhum documento com esse filtro" action={<Button onClick={() => { setSearch(''); setType(''); }}>Limpar filtro</Button>} />
                )
                : (
                  <>
                    <DocumentList
                      showLinks
                      documents={found.slice(0, shown)}
                      extra={(document) => canUpload && !document.replaced && (
                        <Button small icon={Upload} onClick={() => setSending({ previous: document })}>Enviar versão nova</Button>
                      )}
                    />
                    <div className="pager">
                      <span>{plural(found.length, 'documento', 'documentos')}</span>
                      {found.length > shown && <Button small onClick={() => setShown(shown + PAGE)}>Mostrar mais</Button>}
                    </div>
                  </>
                )}
            </>
          );
        }}</Loaded>
      </Card>
      {sending && <SendDialog previous={sending.previous} type={type} onClose={() => setSending(null)} />}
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
        {previous && <p className="soft small">O arquivo anterior continua guardado.</p>}
        <NewDocumentFields draft={draft} onChange={(value) => { setDraft(value); setInvalid(''); }} />
      </div>
    </Dialog>
  );
}
