# Pontos de atenção

## Prazos da lei

Conferidos em dezembro de 2026. Confirme com o órgão do estado antes de agir.

- [ ] **10 de janeiro de 2027: comprovar a vacina de brucelose do segundo semestre** no órgão estadual (fêmeas de 3 a 8 meses). Vale todo ano, em 10 de julho e 10 de janeiro. Estado com campanha própria pode ter outro prazo; estado de risco A fica de fora. [Portaria SDA/MAPA 1.633/2026](http://www.adab.ba.gov.br/wp-content/uploads/portaria_sda_mapa_na___1-633__de_12_de_junho_de_2026.pdf)
- [ ] **1º de janeiro de 2027: começa a identificação individual do PNIB**, em etapas. Até o fim de 2029 entram os animais de programa sanitário, como os vacinados contra brucelose; até o fim de 2032, todos. [Plano do MAPA](https://www.gov.br/agricultura/pt-br/assuntos/sanidade-animal-e-vegetal/saude-animal/rastreabilidade-animal/PNIBVersofinalsemassinaturas.pdf)
- [ ] **Nota fiscal eletrônica já é obrigatória para todo produtor desde 5 de janeiro de 2026.** A emissão pelo sistema foi adiada, então o cliente precisa emitir por fora. [Ajuste SINIEF 27/2024](https://www.confaz.fazenda.gov.br/legislacao/ajustes/2024/AJ027_24)
- [ ] **Tipo de chip.** O leitor que temos é de alta frequência (UHF). Confirmar a norma do brinco eletrônico do PNIB antes de comprar leitor em quantidade.

## Antes de hospedar para clientes

- [ ] **Domínio e HTTPS.** Sem HTTPS a senha viaja aberta. O túnel em `deploy/` já resolve; falta o domínio definitivo, que também entra no QR da carne.
- [ ] **Segredo da API.** Definir `AUTH_JWT_SECRET` com 32 caracteres ou mais. Em produção a API não sobe sem isso. Trocar esse segredo depois derruba todas as sessões e desliga os códigos de duas etapas; por isso defina também `DATA_SECRET`, separado.
- [ ] **Contas de laboratório.** O banco nasce com contas de senha conhecida. Rodar `harden-accounts` (`deploy/README.md`) antes de abrir para fora.
- [ ] **Duas etapas para o administrador da plataforma.** Essa conta alcança todos os clientes. Ligar em Ajustes no primeiro dia.
- [ ] **Cópia de segurança fora da máquina.** Automática, todo dia, com teste de restauração por mês. Hoje a cópia é manual.
- [ ] **Migração em banco que já existe.** Fazer `pg_dump` e rodar `npm run migrate`. O contêiner não aplica sozinho.
- [ ] **Aviso quando o servidor cair.** Ainda não há monitoramento.
- [ ] **Contrato e termo de uso.** Dizer quem é dono dos dados, por quanto tempo ficam guardados depois do fim do contrato e que o suporte pode entrar com registro (LGPD, Doc 13).

## No dia a dia

- [ ] **Suporte sempre com motivo.** O acesso dura no máximo 4 horas, aparece para o cliente em Organização, e ele pode fechar. Não peça a senha do cliente.
- [ ] **Suspender cliente para tudo.** Ninguém entra, mas o celular continua guardando o que for registrado. Avise antes.
- [ ] **Um servidor, um banco.** Se cair, cai para todos os clientes. Decidir quando separar.
- [ ] **Arquivos ficam no banco**, até 8 MB cada. Acompanhar o tamanho; passando de alguns gigabytes, mudar para armazenamento de arquivos.
- [ ] **Limite de tentativas fica na memória da API.** Reiniciar zera a contagem, e com duas cópias da API cada uma conta a sua.
- [ ] **Trocar a senha não desliga o celular que entrou por código.** Aparelho perdido se bloqueia em Aparelhos.
- [ ] **A plataforma pode criar senha provisória para o dono da conta** que perdeu a dele. Fica registrado dos dois lados, mas é poder grande: só depois de confirmar por telefone que é a pessoa.
- [ ] **Publicar banco e API juntos.** Entre a migração 013 e a API nova, cadastrar fazenda dá erro. A API nova sem as migrações até a 021 não abre pasta de embarque, ajustes nem papéis.

## Decisões que valem confirmar

- [ ] **Posição do motorista é dado pessoal (LGPD).** Só é colhida com viagem aberta e o motorista ligando. Falta pôr isso no termo que ele aceita e definir por quanto tempo o caminho fica guardado.
- [ ] **Suporte não registra vacina, peso nem embarque.** Ele vê e arruma cadastro. Foi decidido assim para o histórico do gado ter só quem estava lá (Doc 7 §4).
- [ ] **Quem comprou o animal vê a história inteira dele**, inclusive peso e vacina da fazenda anterior, sem os nomes de quem registrou. Quem vendeu deixa de ver o que o dono novo registra.
- [ ] **Número de GTA vale para a plataforma toda.** Duas contas não usam a mesma guia. Se um cliente digitar errado o número de outro, o segundo é recusado.
- [ ] **CNPJ repetido é recusado**, e o aviso revela que já existe cadastro com ele.
- [ ] **Fazenda de outro cliente só aparece pelo código oficial inteiro** na hora de embarcar. Procurar por nome mostraria a lista de clientes.
- [ ] **Quem vê as pendências:** hoje, todos da fazenda, menos o motorista e a certificadora.
