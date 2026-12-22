import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Download, ExternalLink, Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { download, fileUrl, get } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { plural } from '../../lib/format';
import type { ShipmentDetail } from '../../lib/types';
import { Button, Dialog, Loaded, messageOf, Notice } from '../../ui/kit';

type Contents = {
  pages: number;
  files: { documentId: string; documentClass: string; title: string; mimeType: string; included: boolean; reason: string | null; pages: number }[];
};

/** Papel antes da conferência é papel refeito: se um animal fica, muda a relação e às vezes a guia. */
export function PrintCard({ shipment, onCheck }: { shipment: ShipmentDetail; onCheck?: () => void }) {
  const { sees } = useAuth();
  const [open, setOpen] = useState(false);
  const checked = shipment.status !== 'DRAFT' || !!shipment.steps.find((step) => step.key === 'LOADED')?.done;
  const highlight = checked && shipment.status === 'DRAFT';
  // O papel leva a guia e a nota.
  if (!sees('DOCUMENTS')) return null;
  return (
    <section className={`card folder-print ${highlight ? 'ready' : ''}`} data-guia="embarque-imprimir">
      <div className="card-body stack">
        <h2>Papéis do motorista</h2>
        <p className="soft">
          {checked
            ? 'Capa com os dados da viagem, relação dos animais, guia e nota, tudo de uma vez.'
            : 'Ainda não dá para imprimir. Confira primeiro quem subiu: se um animal ficar para trás, o papel teria que ser feito de novo.'}
        </p>
        <Button variant={highlight ? 'primary' : undefined} icon={Printer} disabled={!checked} onClick={() => setOpen(true)}>
          Imprimir tudo para o motorista
        </Button>
        {!checked && onCheck && <Button variant="quiet" small onClick={onCheck}>Ir para a conferência</Button>}
      </div>
      {open && <PrintDialog shipmentId={shipment.shipmentId} onClose={() => setOpen(false)} />}
    </section>
  );
}

function PrintDialog({ shipmentId, onClose }: { shipmentId: string; onClose: () => void }) {
  const contents = useQuery({
    queryKey: ['shipments', shipmentId, 'folder'],
    queryFn: async () => (await get<{ data: Contents }>(`/shipments/${shipmentId}/folder`)).data,
    // Papel velho não serve: monta de novo a cada abertura.
    gcTime: 0,
    staleTime: 0,
  });
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  // No celular a impressão sai do leitor de PDF, não da página.
  const touch = window.matchMedia('(pointer: coarse)').matches;

  useEffect(() => {
    let created = '';
    let closed = false;
    fileUrl(`/shipments/${shipmentId}/folder.pdf`).then((value) => {
      if (closed) return URL.revokeObjectURL(value);
      created = value;
      setUrl(value);
    }).catch((failure) => setError(messageOf(failure)));
    return () => {
      closed = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [shipmentId]);

  const print = () => {
    if (touch) window.open(url, '_blank');
    else {
      try {
        frame.current!.contentWindow!.focus();
        frame.current!.contentWindow!.print();
      } catch {
        window.open(url, '_blank');
      }
    }
  };
  const openFile = async (documentId: string) => {
    // A aba precisa nascer no toque; o arquivo entra nela quando chega.
    const tab = window.open('', '_blank');
    try {
      const file = await fileUrl(`/documents/${documentId}/content`);
      if (tab) tab.location.href = file;
      setTimeout(() => URL.revokeObjectURL(file), 60_000);
    } catch (failure) {
      tab?.close();
      setError(messageOf(failure));
    }
  };

  return (
    <Dialog
      title="Papéis do motorista"
      onClose={onClose}
      footer={(
        <div className="ship-actions">
          <Button icon={Download} disabled={!url} onClick={() => void download(`/shipments/${shipmentId}/folder.pdf`, 'pasta-do-embarque.pdf').catch((failure) => setError(messageOf(failure)))}>
            Baixar PDF
          </Button>
          <Button variant="primary" icon={Printer} busy={!url && !error} disabled={!url} onClick={print}>Imprimir</Button>
        </div>
      )}
    >
      <div className="stack">
        {error && <Notice tone="warn">{error}</Notice>}
        <Loaded query={contents}>
          {({ pages, files }) => {
            const inside = files.filter((file) => file.included);
            const electronic = (file: Contents['files'][number]) => file.mimeType === 'application/xml';
            const apart = files.filter((file) => !file.included && !electronic(file));
            const onlyXml = files.some(electronic) && !files.some((file) => file.documentClass === 'INVOICE' && !electronic(file));
            return (
              <>
                <div>
                  <h3>Sai nesta impressão: {plural(pages, 'folha', 'folhas')}</h3>
                  <ul className="folder-files">
                    {['Capa com os dados da viagem', 'Relação dos animais', ...inside.map((file) => file.title)].map((name, index) => (
                      <li key={index}><CircleCheck size={18} aria-hidden /><span className="break">{name}</span></li>
                    ))}
                  </ul>
                </div>
                {onlyXml && <Notice tone="warn">A nota da pasta é só o arquivo XML, que não se imprime. Anexe o PDF da nota (DANFE) para o motorista levar.</Notice>}
                {apart.length > 0 && (
                  <div>
                    <Notice tone="warn">
                      {apart.length === 1 ? 'Um arquivo não entra junto. Abra e imprima à parte.' : `${apart.length} arquivos não entram junto. Abra e imprima cada um à parte.`}
                    </Notice>
                    <ul className="folder-files">
                      {apart.map((file) => (
                        <li key={file.documentId}>
                          <span className="break"><strong>{file.title}</strong><span className="soft small">{file.reason}</span></span>
                          <Button small icon={ExternalLink} onClick={() => void openFile(file.documentId)}>Abrir</Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            );
          }}
        </Loaded>
        {url && !touch && <iframe ref={frame} className="folder-frame" src={url} title="Papéis do motorista" />}
      </div>
    </Dialog>
  );
}
