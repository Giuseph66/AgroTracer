import { AuthPrincipal } from '../auth/auth.types';
import { moment } from '../reports/labels';
import { addImage, embedImage, NotPrintable } from './pdf/images';
import { addPdf } from './pdf/merge';
import { A4, Canvas, Pdf, widthOf, wrap } from './pdf/writer';
import type { ShipmentDetail as Shipment } from './shipments.service';

export type FolderFile = {
  documentId: string;
  documentClass: string;
  title: string;
  mimeType: string;
  currentGuide: boolean;
  /** Já se sabe que não entra, e por quê. */
  refused: string | null;
  read: () => Promise<Buffer>;
};

type Included = {
  documentId: string; documentClass: string; title: string; mimeType: string;
  included: boolean; reason: string | null; pages: number;
};

type Brand = { name: string; mime: string | null; content: Buffer | null };

const PURPOSES: Record<string, string> = {
  ABATE: 'Abate', VENDA: 'Venda', MANEJO: 'Manejo', ENGORDA: 'Engorda', REPRODUCAO: 'Reprodução',
  LEILAO: 'Leilão', EXPOSICAO: 'Exposição', TRANSFERENCIA: 'Transferência', OTHER: 'Outra',
};

const LEFT = 42;
const RIGHT = A4.width - 42;
const BOTTOM = A4.height - 48;

/**
 * Um PDF só para o motorista. Os anexos vêm depois da capa no papel, mas são
 * lidos antes: a capa diz o que não deu para juntar, nunca some calado.
 */
export async function buildFolder(
  shipment: Shipment, user: AuthPrincipal, files: FolderFile[], brand?: Brand,
) {
  const appendix = new Pdf();
  const report: Included[] = [];
  for (const { read, refused, currentGuide: _, ...file } of files) {
    const before = appendix.pageCount;
    let reason = refused;
    if (!reason) {
      try {
        const bytes = await read();
        await appendix.attempt(async () => {
          if (file.mimeType === 'application/pdf') addPdf(appendix, bytes);
          else if (file.mimeType === 'application/xml') throw new NotPrintable('é o arquivo eletrônico da nota; imprima o DANFE');
          else await addImage(appendix, file.mimeType, bytes);
        });
      } catch (error) {
        // Leitor de arquivo de fora: qualquer tropeço dele vira "imprima à parte".
        reason = error instanceof NotPrintable ? error.message : 'não deu para juntar este arquivo';
      }
    }
    report.push({ ...file, included: !reason, reason, pages: appendix.pageCount - before });
  }

  const first = cover(shipment, user, report);
  const resources = brand ? await stamp(appendix, first, brand) : '';
  const own = [first, ...herd(shipment)];
  own.forEach((page, index) => {
    const note = `Folha ${index + 1} de ${own.length}`;
    page.text(RIGHT - widthOf(note, 8), A4.height - 26, note, 8, { gray: 0.35 });
    page.text(LEFT, A4.height - 26, `Soberano. Impresso em ${moment(new Date(), user.timeZone)}`, 8, { gray: 0.35 });
  });
  own.forEach((page, index) => appendix.addPage(page.toString(), index ? '' : resources));
  appendix.bringForward(own.length);
  return {
    pdf: appendix.build(`Embarque para ${shipment.destinationName ?? 'destino'}`),
    files: report, pages: appendix.pageCount,
  };
}

/** Nome e logotipo de quem embarca, no canto da capa. Logotipo estragado não derruba a pasta. */
async function stamp(pdf: Pdf, page: Canvas, { name, mime, content }: Brand): Promise<string> {
  const half = (RIGHT - LEFT) / 2;
  const [line] = wrap(name, half, 10, true);
  page.text(RIGHT - widthOf(line!, 10, true), 72, line!, 10, { bold: true });
  if (!content || !mime) return '';
  try {
    let image: Awaited<ReturnType<typeof embedImage>>;
    await pdf.attempt(async () => { image = await embedImage(pdf, mime, content); });
    const scale = Math.min(150 / image!.width, 34 / image!.height);
    const [width, height] = [image!.width * scale, image!.height * scale];
    page.image('Logo', RIGHT - width, 24 + 34 - height, width, height, image!.turn);
    return `/XObject << /Logo ${image!.id} 0 R >>`;
  } catch {
    return '';
  }
}

function cover(shipment: Shipment, user: AuthPrincipal, files: Included[]): Canvas {
  const page = new Canvas();
  const day = (iso: string | null | undefined) => iso ? iso.split('-').reverse().join('/') : null;
  const local = (value: Date | string | null) => value ? moment(value, user.timeZone) : null;

  // Brinco: a marca, em tamanho que não gasta tinta.
  page.box(LEFT, 36, 26, 30, [0.95, 0.73, 0.05]);
  page.text(LEFT + 36, 48, 'Soberano', 11, { bold: true });
  page.text(LEFT + 36, 62, 'Pasta do embarque, para levar no caminhão', 10, { gray: 0.3 });
  page.line(LEFT, 78, RIGHT);

  let y = 104;
  const place = (title: string, name: string, where: string) => {
    page.text(LEFT, y, title, 10, { gray: 0.3 });
    y += 20;
    for (const line of wrap(name, RIGHT - LEFT, 18, true).slice(0, 3)) {
      page.text(LEFT, y, line, 18, { bold: true });
      y += 21;
    }
    if (where) page.text(LEFT, y - 4, where, 11);
    y += 20;
  };
  const city = (...parts: (string | null)[]) => parts.filter(Boolean).join(' / ');
  place('Sai de', shipment.originName, city(shipment.originMunicipality, shipment.originUf));
  place('Vai para', shipment.destinationName ?? 'Destino não informado',
    city(shipment.destinationMunicipality, shipment.destinationUf));

  const count = shipment.animals.filter((animal) => animal.discrepancy !== 'EXCESS').length;
  const guide = shipment.gtaNumber
    ? [shipment.gtaNumber, shipment.gta?.series && `série ${shipment.gta.series}`, shipment.gtaUf].filter(Boolean).join(' ') : null;
  const invoice = shipment.steps.find((step) => step.key === 'INVOICE');
  const facts: [string, string | null][] = [
    ['Animais', String(count)],
    ['Finalidade', shipment.purpose ? PURPOSES[shipment.purpose] ?? shipment.purpose : null],
    ['Caminhão', shipment.vehiclePlate],
    ['Transportadora', shipment.carrierName],
    ['Motorista', shipment.driverName],
    ['Telefone do motorista', shipment.driverPhone],
    [shipment.dispatchedAt ? 'Saída' : 'Data', local(shipment.dispatchedAt ?? new Date())],
    ['Previsão de chegada', local(shipment.expectedArrival)?.slice(0, 10) ?? null],
    ['GTA', guide],
    ['GTA vale até', day(shipment.gta?.validUntil)],
    ['Nota fiscal', invoice?.done ? invoice.detail : null],
  ];
  const half = (RIGHT - LEFT) / 2;
  for (let i = 0; i < facts.length; i += 2) {
    page.line(LEFT, y, RIGHT, y, 0.4, 0.75);
    let tall = 1;
    facts.slice(i, i + 2).forEach(([title, text], column) => {
      const x = LEFT + column * half;
      page.text(x, y + 14, title, 9, { gray: 0.3 });
      const lines = wrap(text ?? 'não informado', half - 14, 12, !!text).slice(0, 2);
      lines.forEach((line, n) => page.text(x, y + 29 + n * 14, line, 12, { bold: !!text, gray: text ? 0 : 0.4 }));
      tall = Math.max(tall, lines.length);
    });
    y += 24 + tall * 14;
  }
  page.line(LEFT, y, RIGHT, y, 0.4, 0.75);

  if (shipment.routeNote) {
    y += 16;
    page.text(LEFT, y, 'Caminho', 9, { gray: 0.3 });
    for (const line of wrap(shipment.routeNote, RIGHT - LEFT, 11).slice(0, 5)) page.text(LEFT, y += 14, line, 11);
  }

  // O fim da folha é das assinaturas: lista comprida é cortada com aviso, nunca calada.
  const floor = BOTTOM - 66;
  const list = (title: string, items: string[]) => {
    if (!items.length) return;
    y += 24;
    if (y > floor - 14) return void page.text(LEFT, floor, `${title} ${items.length}. Veja a lista na tela do embarque.`, 10, { bold: true });
    page.text(LEFT, y, title, 11, { bold: true });
    items.forEach((item, index) => {
      const lines = wrap(item, RIGHT - LEFT - 16, 10);
      if (y > floor) return;
      if (y + lines.length * 13 > floor - 13 && index < items.length - 1) {
        page.text(LEFT + 14, y += 13, `E mais ${items.length - index}. Veja a lista na tela do embarque.`, 10, { bold: true });
        y = floor + 1;
        return;
      }
      page.frame(LEFT, y + 5, 7, 7);
      lines.forEach((line) => page.text(LEFT + 14, y += 13, line, 10));
    });
  };
  const inside = files.filter((file) => file.included);
  list('Vai junto nestas folhas:', [
    `Relação dos animais (${count})`,
    ...inside.map((file) => `${file.title} (${file.pages} ${file.pages === 1 ? 'folha' : 'folhas'})`)]);
  list('Não veio junto. Imprima à parte:', files.filter((file) => !file.included)
    .map((file) => `${file.title}: ${file.reason}`));

  const sign = BOTTOM - 26;
  page.line(LEFT, sign, LEFT + half - 24, sign, 0.8, 0);
  page.line(LEFT + half + 12, sign, RIGHT, sign, 0.8, 0);
  page.text(LEFT, sign + 13, 'Quem carregou', 9, { gray: 0.3 });
  page.text(LEFT + half + 12, sign + 13, 'Motorista', 9, { gray: 0.3 });
  return page;
}

const ROW = 17;
const COLUMNS = [
  { title: 'Nº', x: LEFT }, { title: 'Brinco', x: LEFT + 40 }, { title: 'Chip', x: LEFT + 170 }, { title: 'Conferido', x: RIGHT - 52 },
];

/** Brinco e chip de cada animal, com um quadrado para marcar na chegada. */
function herd(shipment: Shipment): Canvas[] {
  const pages: Canvas[] = [];
  let page: Canvas | undefined;
  let y = 0;
  shipment.animals.filter((animal) => animal.discrepancy !== 'EXCESS').forEach((animal, index) => {
    if (!page || y + ROW > BOTTOM - 8) {
      page = new Canvas();
      pages.push(page);
      page.text(LEFT, 52, 'Relação dos animais', 15, { bold: true });
      const line = wrap(`${shipment.originName} para ${shipment.destinationName ?? 'destino não informado'}`, RIGHT - LEFT, 10)[0]!;
      page.text(LEFT, 68, line, 10, { gray: 0.3 });
      for (const column of COLUMNS) page.text(column.x, 90, column.title, 9, { bold: true });
      page.line(LEFT, 96, RIGHT, 96, 0.8, 0);
      y = 96;
    }
    const chips = [animal.rfidCode, animal.secondaryRfidCode].filter(Boolean).join('  ');
    page.text(COLUMNS[0]!.x, y + 12, String(index + 1), 9, { gray: 0.35 });
    page.text(COLUMNS[1]!.x, y + 12, animal.visualTagNumber ?? 'sem brinco', 11, { bold: !!animal.visualTagNumber });
    page.text(COLUMNS[2]!.x, y + 12, chips || 'sem chip', 9.5, { gray: chips ? 0 : 0.4 });
    page.frame(RIGHT - 34, y + 4, 9, 9);
    page.line(LEFT, y + ROW, RIGHT, y + ROW, 0.3, 0.8);
    y += ROW;
  });
  return pages;
}
