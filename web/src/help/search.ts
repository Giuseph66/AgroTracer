/** Busca do ajudante: entende acento, letra trocada, plural, verbo flexionado e palavra do campo. */
import { plain } from '../lib/text.ts';
import type { Question } from './content.ts';

const STOP = new Set((
  'a o as os um uma uns umas de do da dos das em no na nos nas e ou que se com sem para pra pro por pelo pela ao aos eu ele ela eles elas meu minha meus minhas '
  + 'seu sua voce vc me te la aqui ai isso isto esse essa este esta como qual quais quando onde quem porque por ser foi era sao tem ter tenho tinha ta to tao estou esta estao vou vai '
  + 'fazer faco faz fiz posso pode poder da dar deu quero queria preciso precisa consigo consegue ja mais muito agora hoje so tambem oi ola favor ajuda gente uma coisa jeito'
).split(' '));

/** Palavras que no campo querem dizer a mesma coisa. A primeira dá nome ao grupo. */
const SYNONYMS = [
  'animal boi vaca gado bicho novilha novilho garrote res rebanho cabeca touro',
  'bezerro bezerra cria terneiro',
  'brinco tag brincagem',
  'chip bottom botton rfid eletronico',
  'celular telefone aparelho smartphone tablet',
  'aplicativo app programa',
  'internet sinal rede wifi offline conexao',
  'senha palavra-passe password',
  'codigo pin',
  'entrar login logar acessar acesso',
  'caminhao carreta veiculo caminhonete boiadeiro',
  'motorista caminhoneiro chofer',
  'embarque embarcar carregamento carregar',
  'viagem rota trajeto',
  'pasto piquete invernada potreiro mangueiro',
  'cerca arame divisa',
  'vacina vacinar vacinacao injecao dose',
  'remedio medicamento vermifugo antibiotico',
  'peso pesar pesagem balanca quilo kg',
  'cocho trato racao comedouro',
  'nota nf nfe danfe',
  'guia gta',
  'pessoa funcionario peao usuario empregado colaborador vaqueiro campeiro',
  'apagar excluir deletar remover',
  'corrigir arrumar consertar editar alterar',
  'mudar trocar',
  'errado errada engano errei',
  'imprimir impressora',
  'planilha excel csv',
  'morreu morto morte morrer',
  'sumiu desapareceu sumir fugiu',
  'perdi perdeu perder perdido',
  'roubado roubaram furtado roubo',
  'fazenda propriedade sitio chacara',
  'comprador frigorifico parceiro fornecedor',
  'blockchain prova comprovacao hash',
  'recusado rejeitado negado recusou',
  'localizacao mapa gps rastreio rastrear rastreamento',
  'prenhe prenha prenhez gestante',
  'cadastrar criar adicionar incluir novo nova registrar anotar',
  'doente doenca adoeceu',
  'agua bebedouro',
];

const ENDINGS = ['amento', 'imento', 'acoes', 'acao', 'ando', 'endo', 'indo', 'aram', 'eram', 'iram', 'ado', 'ada', 'ido', 'ida', 'ava', 'ar', 'er', 'ir', 'ei', 'ou', 'eu', 'iu', 'am', 'em', 'a', 'e', 'o', 'i'];

/** Raiz curta: "cadastrei", "cadastrar" e "cadastro" viram a mesma palavra. */
export function stem(word: string): string {
  // "logo" é o desenho da fazenda, não vem de "logar".
  if (word === 'logo') return word;
  let base = word.length > 4 ? word.replace(/oes$/, 'ao').replace(/s$/, '') : word;
  for (const ending of ENDINGS) {
    if (base.endsWith(ending) && base.length - ending.length >= (ending.length > 3 ? 4 : 3)) {
      base = base.slice(0, -ending.length);
      break;
    }
  }
  // cheguei/chegar, busquei/buscar: a letra muda só na escrita.
  return base.replace(/gu$/, 'g').replace(/qu$/, 'c');
}

const GROUP = new Map<string, number>();
SYNONYMS.forEach((line, group) => line.split(' ').forEach((word) => { if (!GROUP.has(stem(word))) GROUP.set(stem(word), group); }));

type Word = { text: string; root: string; group: number | undefined };

// "precisa" não diz o assunto, mas "Precisa de você" é o nome de um quadro da tela.
const words = (text: string): Word[] => plain(text).replace(/precisa de voce/g, 'atencao').split(/[^a-z0-9]+/)
  .filter((word) => (word.length > 1 || /\d/.test(word)) && !STOP.has(word))
  .map((text) => ({ text, root: stem(text), group: GROUP.get(stem(text)) }));

/** Uma letra trocada, faltando, sobrando ou fora de lugar. */
export function oneOff(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  const rest = (text: string, skip: number) => text.slice(start + skip);
  return rest(a, 1) === rest(b, 1) || rest(a, 1) === rest(b, 0) || rest(a, 0) === rest(b, 1)
    || (a[start] === b[start + 1] && a[start + 1] === b[start] && rest(a, 2) === rest(b, 2));
}

/** Quanto uma palavra da pergunta bate com uma do texto; a escrita certa sempre vence a parecida. */
function match(asked: Word, known: Word): number {
  if (asked.text === known.text) return 1;
  if (asked.root === known.root) return 0.92;
  if (asked.group !== undefined && asked.group === known.group) return 0.72;
  // Palavra curta errada por uma letra vira outra palavra ("boi" e "foi", "silo" e "sino").
  if (asked.text.length >= 5 && known.text.length >= 4 && oneOff(asked.text, known.text)) return 0.66;
  // "logo" também não é o começo de "logout".
  if (asked.text.length >= 4 && asked.text !== 'logo' && known.text.startsWith(asked.text)) return 0.6;
  return 0;
}

export type Found = { question: Question; score: number };
export type Index = (query: string, near?: (question: Question) => boolean) => Found[];

/** Abaixo disto o ajudante diz que não achou, em vez de responder outra coisa. */
export const SURE = 0.5;

/** Prepara as perguntas que esta pessoa pode ver; devolve a busca. */
export function buildIndex(questions: Question[]): Index {
  const entries = questions.map((question) => ({
    question,
    fields: [
      { weight: 1, words: words(question.ask) },
      { weight: 0.9, words: words(question.words) },
      { weight: 0.4, words: words([question.answer, ...question.steps ?? []].join(' ')) },
    ],
  }));
  const strength = (asked: Word, entry: typeof entries[number]) => {
    let best = 0;
    for (const field of entry.fields) {
      for (const known of field.words) {
        const value = match(asked, known) * field.weight;
        if (value > best) best = value;
      }
    }
    return best;
  };

  return (query, near) => {
    const asked = [...new Map(words(query).map((word) => [word.root, word])).values()];
    if (asked.length === 0) return [];
    const table = entries.map((entry) => asked.map((word) => strength(word, entry)));
    // Palavra que aparece em quase tudo diz pouco; a rara decide.
    const rarity = asked.map((_, column) => {
      const seen = table.filter((row) => row[column]! >= 0.6).length;
      return Math.log(1 + entries.length / (1 + seen));
    });
    const total = rarity.reduce((sum, value) => sum + value, 0);
    // "oq" e o nome do bicho não mudam o assunto: ficam fora da conta do que faltou.
    const telling = asked.flatMap((word, column) => word.text.length > 2 && word.group !== GROUP.get('animal') ? [column] : []);
    return entries
      .map(({ question, fields }, row) => {
        const covered = table[row]!.reduce((sum, value, column) => sum + value * rarity[column]!, 0) / total;
        // Entre duas parecidas, vence a pergunta mais enxuta que cobre o que foi dito.
        const title = fields[0]!.words;
        const focus = title.length ? title.filter((known) => asked.some((word) => match(word, known) >= 0.6)).length / title.length : 0;
        // Metade do que foi dito sem nada parecido aqui é outro assunto: "mudar foto" não é "guardar foto".
        const missing = telling.filter((column) => table[row]![column] === 0).length;
        const half = telling.length > 1 && missing * 2 >= telling.length;
        return { question, score: (covered + focus * 0.12) * (half ? 0.75 : 1) + (near?.(question) ? 0.04 : 0) };
      })
      .filter((item) => item.score > 0.12)
      .sort((a, b) => b.score - a.score);
  };
}
