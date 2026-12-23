# Documento 23 — Atalhos do campo

Pedido do dono (2026-12-22): tarefas que juntam passos, **opcionais, como
atalhos**. Os caminhos de sempre continuam iguais.

## 1. O que são

| Atalho | O que faz | Grava |
|---|---|---|
| Vacina e brinco oficial | Vacina e lê o número oficial do mesmo animal, sem ele voltar ao brete | `VACCINATION`, `LINK_IDENTIFIER` |
| Bezerras da brucelose | Lista as fêmeas de 3 a 8 meses sem a dose, a mais urgente primeiro | os mesmos, se vacinar dali |
| Avisar o patrão | Um toque na figura do que viu | `FIELD_NOTICE` |
| Vários serviços | Escolhe uma vez pesar, vacinar, mudar pasto e número oficial; depois só passa o gado | um evento por serviço e animal |
| Carregar o caminhão | Confere cada boi que sobe contra a lista do embarque | `SHIPMENT_CHECKPOINT` `LOADED` |
| Apartar no brete | Separa por peso, sexo ou lote com uma seta grande | nada; `PADDOCK_CHANGE` só se a pessoa confirmar a mudança de pasto |
| Magro ou gordo | Toca no desenho do corpo, nota de 1 a 5 | `BODY_SCORE` |
| Anotar cobertura | Escolhe a vaca e o touro do rebanho | `BREEDING` |
| Prenha ou vazia | Toca numa das duas figuras; só técnico e veterinário | `PREGNANCY_CHECK` |

Ficam numa entrada só do Início, "Atalhos". Em Ajustes cada pessoa liga e desliga
os seus; começam ligados. A permissão da sessão sempre filtra (Doc 20 §8), e o
motorista não tem atalho.

Depois entraram mais cinco (2026-12-23), no mesmo "Atalhos" e com o mesmo liga
e desliga:

| Atalho | O que faz | Grava |
|---|---|---|
| Contar o pasto | Digita quantos viu e diz se bateu, faltou ou sobrou | `PADDOCK_COUNT` |
| Ronda do pasto | Água, cocho e cerca: boa ou ruim | `PADDOCK_ROUND`, e um `FIELD_NOTICE` para cada "ruim" |
| Anotar chuva | Chuva do dia em milímetros | `RAIN_READING` |
| Meu dia | Mostra o que a pessoa fez hoje, contado no próprio aparelho | nada |
| Chamar o responsável | Liga ou abre o WhatsApp de quem tem telefone cadastrado | nada |

E mais três, também no mesmo "Atalhos":

| Atalho | O que faz | Grava |
|---|---|---|
| Vaca no cio | Escolhe a vaca, o sinal visto em figura (se quiser) e a hora: agora ou mais cedo | `HEAT_OBSERVED` |
| Desmamar | Junta os bezerros, pergunta o pasto novo e, se quiser, o peso de cada um | `WEANING` e, quando houver, `PADDOCK_CHANGE` e `WEIGHING` |
| Sal ou ração | Pasto, o que foi posto e quantos sacos | `SUPPLY_PLACED` |

O motorista continua sem atalho. Contar, ronda e sal ou ração também dependem de o
plano ter Pastos.

## 2. Decisões

- **DECISÃO — aviso não é baixa nem diagnóstico.** `FIELD_NOTICE` não muda
  situação, peso nem carência. "Achei morto" pede que alguém registre a morte.
- **DECISÃO — resolver fica fora do evento.** O aviso é fato e não muda.
  `core.notice_resolution` guarda quem resolveu, quando e a nota, com auditoria
  (`FIELD_NOTICE_RESOLVED`). Refazer as projeções não reabre aviso resolvido.
- **DECISÃO — a vacina de brucelose é marcada no catálogo** (`vet_product.target`),
  nunca adivinhada pelo nome. Sem produto marcado, o app diz que falta marcar.
- **DECISÃO — macho não recebe** (`ERR-SAN-006`): o PNCEBT proíbe em qualquer
  idade. A idade só avisa, porque a data de nascimento pode estar errada e o
  estado pode ter regra própria.
- **DECISÃO — a carência não é sugerida.** Não achamos o prazo em fonte oficial:
  quem cadastra o produto informa o da bula.
- **DECISÃO — número oficial entra por `LINK_IDENTIFIER`** e o operador pode. Só
  uma vez por animal (R5); corrigir número errado continua fora do app.
- **DECISÃO — conferir o caminhão não muda o embarque.** O que faltou fica escrito
  na viagem, com quantos subiram e quantos eram. Quem tira o animal do embarque é
  o site (cancelar e refazer) ou a conferência da chegada.
- **DECISÃO — só a origem confere.** O motorista não vê a lista de animais (Doc 7).

- **DECISÃO — apartar não é fato.** A seta usa o último peso, o sexo ou o lote
  que o aparelho conhece; sem o dado, diz "não sei", nunca um lado padrão.
- **DECISÃO — toque só com técnico ou veterinário** no app, mais restrito que a
  API e o site, que aceitam também operador e produtor.
- **DECISÃO — cio é observação, não cobertura.** `HEAT_OBSERVED` não muda a
  situação da fêmea. Cobertura continua pedindo o touro cadastrado; sem ele a
  anotação é no site. "Mais cedo" pede só a hora: a que hoje ainda não chegou é a
  de ontem.
- **DECISÃO — desmame grava só a data.** O pasto novo e o peso usam os registros
  de sempre, e o peso só aparece para quem pesa (Doc 7). Desmama-se uma vez.
- **DECISÃO — quem se cobra o desmame.** Bezerro nascido na fazenda ou com mãe
  ligada, com data de nascimento, entre a idade dos Ajustes (8 meses se ninguém
  mudar) e 24 meses, sem desmame anotado. Comprado sem mãe chegou separado.
- **DECISÃO — sal ou ração não é leitura de cocho.** Não entra na nota nem na
  sugestão de trato.
- **DECISÃO — nota de corpo inteira no app** (1 a 5); o meio ponto fica no site.

Na pesagem, a carência aparece em vermelho e não bloqueia, e depois de gravar a
tela diz se engordou ou emagreceu contra o último peso conhecido.

## 3. Fazenda marcada, no que faltava

Documentos, aparelhos, pendências e abates mostravam a organização inteira a quem
trabalha numa fazenda só. Agora seguem as fazendas marcadas
(`api/src/auth/farm-scope.ts`):

- **Documento:** o que está preso a fazenda, animal ou embarque dela, e o que a
  própria pessoa guardou.
- **Aparelho:** o próprio e o de quem tem uma dessas fazendas marcada.
- **Pendência:** pela fazenda do registro. As antigas não guardavam a fazenda, e
  aí vale o aparelho.
- **Abate, carcaça e lote:** pela fazenda em que foram registrados.

Fontes: [manual do MVC, PNCEBT](https://www.gov.br/agricultura/pt-br/assuntos/sanidade-animal-e-vegetal/saude-animal/programas-de-saude-animal/pncebt/manual-do-mvc.pdf) ·
[IN 33/2007, RB51](https://goias.gov.br/agrodefesa/wp-content/uploads/sites/49/2014/09/pncebt-in-33-de-24-08-2007-formularios-rb51-246.pdf)

## 4. Tarefas da equipe

Quem cuida da fazenda cria no site (**Dia a dia → Tarefas**); quem está no curral
vê "Tarefas de hoje" em "Mais coisas" e marca como feito, com ou sem internet.

- **DECISÃO — tarefa é pedido, não fato.** Não é evento, não tem hash e não prova
  nada. Marcar como feito não cria vacina, pesagem nem outro registro.
- **DECISÃO — quem faz o quê.** Criam, mudam e cancelam: produtor, técnico e
  administração. Operador e veterinário veem e marcam as dele e as de qualquer um.
  Auditoria só lê. Motorista, certificadora e frigorífico não têm. O suporte não
  marca como feito.
- **DECISÃO — área "Avisos do campo"** no papel próprio (`NOTICES`); nenhum plano
  desliga.
- **DECISÃO — o reenvio não duplica.** Marcar o que já está feito responde com
  quem fez primeiro. Só a tarefa cancelada recusa (`ERR-TASK-002`). Outros códigos:
  `ERR-TASK-001` (pessoa, pasto ou animal de outra fazenda) e `ERR-TASK-003`
  (mudar ou cancelar o que já foi feito).
- **DECISÃO — a hora é a do toque**, entre a criação da tarefa e a hora do envio.
- **DECISÃO — atrasada** é a aberta com o dia vencido no fuso da fazenda; entra em
  Avisos só para quem cria tarefa.
