/** Passeio de cada tela: de 2 a 4 paradas. Alvo que não existe é pulado; ver `tour.tsx`. */
import type { Stop } from './content.ts';

export type Tour = {
  /** Guardado em `toursDone`; a API lê `provas` e `relatorios`. */
  id: string;
  path: string;
  name: string;
  stops: Stop[];
};

const HEAD = '.page-head h1';

/** O menu ainda chama a organização pelo endereço antigo, que só redireciona para a aba dos ajustes. */
export const moved = (path: string) => (path === '/organizacao' ? '/ajustes/organizacao' : path);

export const TOURS: Tour[] = [
  {
    id: 'painel', path: '/', name: 'Painel', stops: [
      { on: ['guia:painel-numeros', '.page .stats'], title: 'A fazenda em números', text: 'O retrato de hoje: quantos animais, peso, carência e viagem.' },
      { on: ['guia:painel-atencao', 'card:Precisa de você'], title: 'O que espera você', text: 'Toque num item e ele leva direto ao lugar. Resolveu, some daqui.' },
      { on: ['.search', '.search-open'], title: 'Ache qualquer animal', text: 'Digite o brinco para abrir a ficha, ou uma palavra para filtrar a lista da tela.' },
      { on: ['.bell'], title: 'O sino acompanha você', text: 'A mesma lista do painel, em todas as telas.' },
    ],
  },
  {
    id: 'indicadores', path: '/indicadores', name: 'Indicadores', stops: [
      { on: ['guia:indicadores-abas', '.page .tabs'], title: 'Um assunto por vez', text: 'Troque o assunto para ver outros gráficos.' },
      { on: ['guia:indicadores-periodo'], title: 'Escolha o período', text: 'Os gráficos mudam junto. Período maior mostra melhor a tendência.' },
      { on: ['guia:indicadores-grafico', '.page .card'], title: 'Leia o gráfico', text: 'Falta de dado aparece como falta, nunca como zero.' },
    ],
  },
  {
    id: 'rebanho', path: '/rebanho', name: 'Animais', stops: [
      { on: ['guia:animal-cadastrar', 'botao:Cadastrar animal'], title: 'Animal novo', text: 'Brinco, sexo e origem bastam para começar.' },
      { on: ['guia:rebanho-filtros', '.page .filters'], title: 'Filtre a lista', text: 'Por situação, fase ou pasto. É aqui que se acha quem está sem chip ou sem peso.' },
      { on: ['guia:rebanho-lista', '.page .table-wrap'], title: 'Toque para abrir a ficha', text: 'Na ficha ficam peso, vacina, brinco e tudo que já aconteceu com ele.' },
    ],
  },
  {
    id: 'pastos', path: '/pastos', name: 'Pastos', stops: [
      { on: ['guia:pastos-mapa', '.paddock-map'], title: 'A fazenda no mapa', text: 'Cada área desenhada é um pasto.' },
      { on: ['guia:pasto-desenhar', 'botao:Desenhar pasto'], title: 'Pasto novo', text: 'Toque nos cantos do pasto e dê um nome.' },
      { on: ['guia:pasto-trazer', 'botao:Trazer animais'], title: 'Mudou o gado?', text: 'Use este botão no pasto para onde ele foi.' },
    ],
  },
  {
    id: 'lotes', path: '/lotes', name: 'Lotes', stops: [
      { on: ['guia:lote-montar', 'botao:Montar lote'], title: 'Junte os animais', text: 'Lote é um grupo com nome. Cada animal fica em um só.' },
      { on: ['guia:lotes-lista', '.page .table-wrap'], title: 'Compare os lotes', text: 'Peso médio e ganho por dia mostram quem está indo melhor.' },
    ],
  },
  {
    id: 'cocho', path: '/cocho', name: 'Leitura de cocho', stops: [
      { on: ['guia:cocho-pastos', '.page .card'], title: 'Os pastos com cocho', text: 'Cada um mostra o que já foi lido hoje e o que fazer com o trato.' },
      { on: ['guia:cocho-nota'], title: 'Dê a nota', text: 'Olhe a sobra antes do trato, toque em Ler o cocho e escolha a figura.' },
      { on: ['guia:cocho-sugestao'], title: 'O que fazer com o trato', text: 'O sistema sugere pela nota. Quem decide é você.' },
      { on: ['guia:cocho-historico'], title: 'Os últimos dias', text: 'Cocho lambido muitos dias seguidos quer dizer que está faltando comida.' },
    ],
  },
  {
    id: 'reproducao', path: '/reproducao', name: 'Reprodução', stops: [
      { on: ['guia:reproducao-acoes', '.page-head .actions'], title: 'Anote o que aconteceu', text: 'Cobertura, inseminação, toque e parto ficam nestes botões.' },
      { on: ['guia:reproducao-situacao', '.page .stats'], title: 'Como estão as fêmeas', text: 'Quantas prenhes, vazias e esperando o toque.' },
      { on: ['guia:reproducao-lista', '.page .table-wrap'], title: 'Fêmea por fêmea', text: 'A data do parto previsto aparece aqui.' },
    ],
  },
  {
    id: 'sanidade', path: '/sanidade', name: 'Vacinas e remédios', stops: [
      { on: ['guia:vacina-aplicar', 'botao:Registrar aplicação'], title: 'Aplicou, registre', text: 'Dá para marcar o lote inteiro de uma vez.' },
      { on: ['guia:carencia-lista', 'card:Em carência agora'], title: 'Quem ainda não pode ir', text: 'O dia em que cada animal fica liberado para o abate.' },
      { on: ['guia:produto-cadastrar', 'botao:Cadastrar produto'], title: 'Os produtos da fazenda', text: 'A carência vem da bula e não muda depois.' },
    ],
  },
  {
    id: 'calendario', path: '/calendario', name: 'Calendário', stops: [
      { on: ['guia:calendario-regra', 'botao:Criar regra'], title: 'Crie a regra', text: 'Diga a vacina, a idade e se repete. O sistema confere sozinho.' },
      { on: ['guia:calendario-lista', '.page .card'], title: 'Quem precisa da dose', text: 'Os atrasados vêm primeiro.' },
    ],
  },
  {
    id: 'exames', path: '/exames', name: 'Exames', stops: [
      { on: ['guia:exame-coleta', 'botao:Registrar coleta'], title: 'Comece pela coleta', text: 'O exame fica esperando o resultado.' },
      { on: ['guia:exame-lista', '.page .table-wrap', '.page .card'], title: 'O que falta chegar', text: 'Quando o laudo vier, informe o resultado na mesma linha.' },
    ],
  },
  {
    id: 'embarques', path: '/embarques', name: 'Embarques', stops: [
      { on: ['guia:embarque-novo', 'botao:Montar embarque'], title: 'Abra uma pasta', text: 'Cada embarque é uma pasta. Dá para preparar hoje e sair amanhã.' },
      { on: ['guia:embarque-etapas'], title: 'As etapas do embarque', text: 'Animais, caminhão, GTA, nota, carga conferida e saída. O que ficou pronto fica verde.' },
      { on: ['guia:embarque-lista', '.page .table-wrap', '.page .tabs'], title: 'Toque para abrir', text: 'Dentro ficam as etapas, os papéis do motorista e a chegada.' },
      { on: ['guia:embarque-imprimir'], title: 'Papéis do motorista', text: 'Confira quem subiu no caminhão. Só depois o botão de imprimir abre.' },
    ],
  },
  {
    id: 'viagens', path: '/viagens', name: 'Viagens', stops: [
      { on: ['guia:viagens-mapa'], title: 'Onde está o caminhão', text: 'O celular do motorista mostra o caminho. Olhe há quanto tempo chegou a última posição.' },
      { on: ['guia:viagens-lista', '.page .card'], title: 'As viagens abertas', text: 'Toque em Abrir viagem para ver o caminho e tudo que aconteceu.' },
      { on: ['guia:viagens-avisar'], title: 'Avisar no caminho', text: 'Parou ou teve problema, e por quê. O resto o caminho já mostra.' },
    ],
  },
  {
    id: 'gta', path: '/gta', name: 'GTA', stops: [
      { on: ['guia:gta-sem-guia', 'card:Viagens sem guia'], title: 'Quem está sem guia', text: 'Anote o número antes de o caminhão pegar a estrada.' },
      { on: ['guia:gta-lista', '.page .table-wrap', HEAD], title: 'As guias anotadas', text: 'O sistema guarda a guia e avisa a validade. Quem emite é o órgão do estado.' },
    ],
  },
  {
    id: 'frota', path: '/frota', name: 'Frota', stops: [
      { on: ['guia:frota-abas', '.page .tabs'], title: 'Veículos e motoristas', text: 'Cada um na sua aba.' },
      { on: ['guia:frota-cadastrar'], title: 'Cadastre aqui', text: 'O sistema avisa quando a CNH ou o documento está para vencer.' },
      { on: ['guia:frota-motorista-codigo', 'guia:frota-abas'], title: 'O acesso do motorista', text: 'Na aba Motoristas, o administrador toca em Dar acesso ao aplicativo e passa o código.' },
    ],
  },
  {
    id: 'avisos', path: '/avisos', name: 'Avisos do campo', stops: [
      { on: ['.page .tabs'], title: 'Em aberto e resolvidos', text: 'O que já foi resolvido fica guardado na outra aba.' },
      { on: ['guia:aviso-resolver', 'botao:Resolvido', '.page .card'], title: 'Resolveu? Marque', text: 'Os avisos chegam do celular da turma. Bicho e água vêm primeiro.' },
    ],
  },
  {
    id: 'pendencias', path: '/pendencias', name: 'Pendências', stops: [
      { on: ['.page .card', '.page .state'], title: 'O que não foi aceito', text: 'Cada cartão diz o motivo e o que fazer.' },
      { on: ['guia:pendencia-resolver', 'botao:Resolver'], title: 'Depois de arrumar', text: 'Registre do jeito certo primeiro. Aqui você só conta o que foi feito.' },
    ],
  },
  {
    id: 'registros', path: '/registros', name: 'Registros do campo', stops: [
      { on: ['.page .filters'], title: 'Procure por dia, tipo ou pessoa', text: 'Tudo que foi anotado nesta fazenda está aqui.' },
      { on: ['.page .table-wrap', '.page .card'], title: 'Do mais novo ao mais antigo', text: 'Com o nome de quem fez e a hora.' },
    ],
  },
  {
    id: 'abate', path: '/abate', name: 'Abate', stops: [
      { on: ['card:Esperando informação de abate'], title: 'Quem chegou', text: 'O animal entra aqui quando a entrega é registrada.' },
      { on: ['card:Animais abatidos'], title: 'A carcaça', text: 'Informe o peso para ver o rendimento.' },
    ],
  },
  {
    id: 'pessoas', path: '/pessoas', name: 'Pessoas', stops: [
      { on: ['guia:pessoa-cadastrar', 'botao:Cadastrar pessoa'], title: 'Gente nova', text: 'Para quem só usa o celular, bastam o nome e o papel.' },
      { on: ['guia:pessoa-codigo', 'botao:Gerar código do celular'], title: 'O código do celular', text: 'São 8 números. Valem uma vez só, por 24 horas.' },
      { on: ['guia:pessoa-mudar', 'botao:Mudar acesso'], title: 'Mudar ou suspender', text: 'Papel, fazendas, senha provisória e suspensão ficam aqui.' },
    ],
  },
  {
    id: 'papeis', path: '/papeis', name: 'Papéis e acessos', stops: [
      { on: ['guia:papeis-abas', '.page .tabs'], title: 'Três perguntas', text: 'O que a pessoa faz, quem mexe em cada assunto e quais papéis existem.' },
      { on: ['guia:papeis-pessoas', '.page .card'], title: 'Toque num nome', text: 'Aparece o que a pessoa anota, o que só olha e o que não vê.' },
      { on: ['guia:papeis-tirar', 'guia:papeis-acesso'], title: 'Tirar um acesso', text: 'Escolha o que ela não deve ver. Antes de salvar, confira o que muda.' },
      { on: ['guia:papeis-novo'], title: 'Um papel do seu jeito', text: 'Parta de um pronto e tire o que não serve.' },
    ],
  },
  {
    id: 'aparelhos', path: '/aparelhos', name: 'Aparelhos', stops: [
      { on: ['.page .table-wrap', '.page .card'], title: 'Os celulares da fazenda', text: 'Quem usa cada um e quando deu sinal pela última vez.' },
      { on: ['guia:aparelho-bloquear', 'botao:Bloquear aparelho'], title: 'Perdeu? Bloqueie', text: 'O celular para na hora. Se aparecer, dá para liberar.' },
    ],
  },
  {
    id: 'propriedades', path: '/propriedades', name: 'Propriedades', stops: [
      { on: ['botao:Cadastrar propriedade'], title: 'Outra fazenda', text: 'Cada fazenda tem os seus animais, pastos e números.' },
      { on: ['guia:fazenda-editar', 'botao:Editar'], title: 'Diga onde ela fica', text: 'Em Editar, marque o ponto da sede. O mapa das viagens usa esse ponto.' },
      { on: ['.page .table-wrap'], title: 'As fazendas da conta', text: 'Quantos animais há em cada uma e qual está aberta agora.' },
    ],
  },
  {
    id: 'parceiros', path: '/parceiros', name: 'Parceiros', stops: [
      { on: ['guia:parceiro-cadastrar', 'botao:Cadastrar parceiro'], title: 'Com quem você negocia', text: 'Comprador, frigorífico, leilão e transportadora.' },
      { on: ['.page .filters', '.page .card'], title: 'Todos num lugar', text: 'Eles aparecem na hora de escolher o destino do embarque.' },
    ],
  },
  {
    id: 'documentos', path: '/documentos', name: 'Documentos', stops: [
      { on: ['guia:documento-enviar', 'botao:Enviar documento'], title: 'Guarde o papel', text: 'PDF ou foto, até 8 MB.' },
      { on: ['.page .filters', '.page .card'], title: 'Ache depois', text: 'Procure pelo nome, pelo número ou pelo tipo.' },
    ],
  },
  {
    id: 'organizacao', path: '/ajustes/organizacao', name: 'Organização', stops: [
      { on: ['guia:organizacao-dados', '.page .card'], title: 'Os dados da conta', text: 'Nome, CNPJ, telefone e cidade. Mudou algo, toque em Salvar ajustes.' },
    ],
  },
  {
    id: 'importar', path: '/importar', name: 'Trazer planilha', stops: [
      { on: ['.page-head .btn'], title: 'Comece pelo modelo', text: 'Ele já vem com as colunas certas.' },
      { on: ['guia:planilha-arquivo', 'card:1. Escolha o arquivo'], title: 'Escolha o arquivo', text: 'Nada é gravado antes de você conferir.' },
    ],
  },
  {
    id: 'provas', path: '/provas', name: 'Blockchain', stops: [
      { on: ['guia:provas-situacao', '.page .card'], title: 'Está tudo comprovado?', text: 'A resposta de cima diz se os registros já têm prova.' },
      { on: ['guia:provas-conferir'], title: 'Confira um registro', text: 'Toque em Código, cole o código do registro e confira.' },
      { on: ['guia:provas-viagem'], title: 'As provas de uma viagem', text: 'Toque numa viagem para ver todos os registros dela.' },
    ],
  },
  {
    id: 'relatorios', path: '/relatorios', name: 'Relatórios', stops: [
      { on: ['campo:Qual relatório', '.page .card'], title: 'Escolha o relatório', text: 'Rebanho, peso, sanidade, viagens e outros.' },
      { on: ['guia:relatorio-imprimir', 'botao:Imprimir relatório'], title: 'Imprima ou guarde', text: 'Na janela da impressora dá para salvar em PDF.' },
      { on: ['card:Dossiê de um animal'], title: 'A vida de um animal', text: 'Um PDF para o comprador ou a certificadora.' },
    ],
  },
  {
    id: 'auditoria', path: '/auditoria', name: 'Quem mexeu', stops: [
      { on: ['.page .filters'], title: 'Procure a mudança', text: 'Por pessoa ou pelo que foi feito.' },
      { on: ['.page .table-wrap', '.page .card'], title: 'Quem, quando e o quê', text: 'Esta lista ninguém apaga.' },
    ],
  },
  {
    id: 'ajustes', path: '/ajustes', name: 'Ajustes', stops: [
      { on: ['guia:ajustes-abas'], title: 'Só para você', text: 'O que muda aqui vale só para a sua conta. Toque numa parte para abrir.' },
      { on: ['guia:ajustes-todos'], title: 'Para toda a organização', text: 'O que muda nestas partes vale para todas as pessoas.' },
    ],
  },
  {
    id: 'ajustes-aparencia', path: '/ajustes/aparencia', name: 'Ajustes: aparência', stops: [
      { on: ['guia:ajustes-tema'], title: 'Claro ou escuro', text: 'Escolha o fundo da tela. Muda na hora.' },
      { on: ['guia:ajustes-aparencia', '.size-control'], title: 'Do seu tamanho', text: 'Tamanho e cor da letra. A tela muda na hora.' },
    ],
  },
  {
    id: 'ajustes-regras', path: '/ajustes/avisos', name: 'Ajustes: avisos e prazos', stops: [
      { on: ['guia:ajustes-avisos'], title: 'Quando avisar', text: 'Com quantos dias o sistema lembra de documento, GTA, exame e parto.' },
    ],
  },
  {
    id: 'ajustes-embarque', path: '/ajustes/embarque', name: 'Ajustes: embarque e rastreio', stops: [
      { on: ['guia:ajustes-embarque'], title: 'O que o embarque exige', text: 'Escolha se a falta de GTA só avisa ou não deixa o caminhão sair.' },
      { on: ['guia:ajustes-rastreio'], title: 'Rastreio', text: 'Liga ou desliga o caminho mostrado pelo celular do motorista.' },
    ],
  },
  {
    id: 'ajustes-suporte', path: '/ajustes/suporte', name: 'Ajustes: suporte e cópia', stops: [
      { on: ['guia:organizacao-suporte'], title: 'Quem do suporte entrou', text: 'Você abre e fecha essa porta quando quiser.' },
      { on: ['guia:organizacao-copia'], title: 'A sua cópia', text: 'Um arquivo com os cadastros e o histórico, para guardar com você.' },
    ],
  },
  {
    id: 'perfil', path: '/perfil', name: 'Meu perfil', stops: [
      { on: ['guia:perfil-dados', 'card:Meus dados'], title: 'Os seus dados', text: 'O telefone serve para receber o código do celular.' },
      { on: ['guia:perfil-senha'], title: 'A sua senha', text: 'Toque em Trocar senha quando quiser.' },
      { on: ['guia:perfil-duas-etapas'], title: 'Uma segunda tranca', text: 'Além da senha, um código que só o seu celular mostra.' },
      { on: ['guia:perfil-aparelhos'], title: 'Aberta em outro lugar?', text: 'Tirar os outros fecha a sua conta nos outros aparelhos.' },
    ],
  },
  {
    id: 'clientes', path: '/clientes', name: 'Clientes', stops: [
      { on: ['guia:cliente-cadastrar', 'botao:Cadastrar cliente'], title: 'Cliente novo', text: 'Cria a conta e a senha provisória de quem administra.' },
      { on: ['.page .table-wrap', '.page .card'], title: 'Quem está usando', text: 'O último registro mostra se o cliente está em uso. Toque para abrir.' },
    ],
  },
  {
    id: 'suporte', path: '/suporte', name: 'Acessos do suporte', stops: [
      { on: ['.page .table-wrap', '.page .card'], title: 'Cada entrada fica anotada', text: 'Quem entrou, em qual cliente, por quê e até quando.' },
    ],
  },
];

/** "Mostra para mim" dos primeiros passos: o lugar certo na tela de cada passo. */
export const STEP_STOPS: Record<string, Stop[]> = {
  organization: [{ on: ['guia:organizacao-dados', '.page-head h1'], title: 'Preencha aqui', text: 'Município, UF e telefone já bastam. Depois toque em Salvar ajustes.' }],
  farm: [{ on: ['guia:fazenda-editar', 'botao:Editar', 'botao:Cadastrar propriedade'], title: 'Marque a sede', text: 'Toque aqui e, quando estiver na fazenda, use o botão Usar minha localização.' }],
  paddocks: [{ on: ['guia:pasto-desenhar', 'botao:Desenhar pasto'], title: 'Desenhe o primeiro', text: 'Toque aqui e marque no mapa cada canto do pasto.' }],
  people: [{ on: ['guia:pessoa-cadastrar', 'botao:Cadastrar pessoa'], title: 'Cadastre a primeira pessoa', text: 'Quem só usa o celular não precisa de e-mail nem senha.' }],
  phone: [{ on: ['guia:pessoa-codigo', 'botao:Gerar código do celular', 'botao:Cadastrar pessoa'], title: 'O código sai daqui', text: 'Gere o código da pessoa e digite os 8 números no aplicativo do celular dela.' }],
  animals: [{ on: ['guia:animal-cadastrar', 'botao:Cadastrar animal'], title: 'Cadastre o primeiro', text: 'Muitos animais? No menu, Trazer planilha cadastra todos de uma vez.' }],
  chips: [{ on: ['guia:rebanho-filtros', '.page .filters', 'botao:Cadastrar animal'], title: 'Ache quem está sem chip', text: 'Em Situação, escolha Sem chip. Abra o animal e use Mais ações.' }],
  weighing: [{ on: ['guia:rebanho-lista', '.page .table-wrap', '.page-head h1'], title: 'O peso fica na ficha', text: 'Toque num animal. O operador e o técnico têm o botão Registrar peso; no curral, o celular é mais rápido.' }],
  'my-weighing': [{ on: ['guia:rebanho-lista', '.page .table-wrap', '.page-head h1'], title: 'O peso fica na ficha', text: 'Toque num animal e em Registrar peso. No curral, o celular é mais rápido.' }],
  calendar: [{ on: ['guia:calendario-regra', 'botao:Criar regra'], title: 'Crie a primeira regra', text: 'Diga a vacina, em quais animais e se repete.' }],
  fleet: [{ on: ['guia:frota-cadastrar', 'botao:Cadastrar veículo', '.page-head .btn.primary'], title: 'Caminhão e motorista', text: 'Cadastre o caminhão aqui. Depois passe para a aba Motoristas.' }],
  shipment: [{ on: ['guia:embarque-novo', 'botao:Montar embarque'], title: 'Comece por aqui', text: 'Abre uma pasta. Escolha destino e animais; o resto você completa até a hora de sair.' }],
  trough: [{ on: ['guia:cocho-nota', 'guia:cocho-pastos', '.page-head h1'], title: 'A nota do dia', text: 'Escolha o pasto e a nota pela sobra que está no cocho.' }],
  'my-trough': [{ on: ['guia:cocho-nota', 'guia:cocho-pastos', '.page-head h1'], title: 'A nota do dia', text: 'Escolha o pasto e a nota pela sobra que está no cocho.' }],
  settings: [{ on: ['guia:ajustes-todos', 'guia:ajustes-abas', '.page h1'], title: 'As regras da fazenda', text: 'Veja Avisos e prazos e Embarque e rastreio. Se estiver bom assim, pode deixar.' }],
  products: [{ on: ['guia:produto-cadastrar', 'botao:Cadastrar produto'], title: 'Produto novo', text: 'Tenha a bula na mão: a carência não muda depois.' }],
  'my-health': [{ on: ['guia:vacina-aplicar', 'botao:Registrar aplicação'], title: 'Registre a dose', text: 'Escolha o produto, o dia e os animais.' }],
  'my-exam': [{ on: ['guia:exame-coleta', 'botao:Registrar coleta'], title: 'Comece pela coleta', text: 'Depois ela fica esperando o resultado.' }],
  'my-notice': [{ on: ['.page .tabs', '.page-head h1'], title: 'Os avisos chegam aqui', text: 'Eles saem do celular, em Atalhos, Avisar o patrão.' }],
  'my-device': [{ on: ['.page-head h1'], title: 'O código vem da fazenda', text: 'Peça os 8 números a quem administra e digite no aplicativo do celular.' }],
  receive: [{ on: ['guia:embarque-lista', '.page .table-wrap', '.page .tabs', '.page-head h1'], title: 'Abra o embarque que chegou', text: 'Em Em viagem, abra o embarque, toque em Receber e marque quem chegou.' }],
  slaughter: [{ on: ['botao:Registrar abate', 'card:Esperando informação de abate'], title: 'Quem está esperando', text: 'Os animais recebidos aparecem aqui para registrar o abate.' }],
  'cut-lot': [{ on: ['botao:Montar lote de cortes', 'card:Animais abatidos'], title: 'Do abate à embalagem', text: 'Informe a carcaça e depois monte o lote para gerar a etiqueta.' }],
  'my-phone': [{ on: ['guia:perfil-dados', 'card:Meus dados'], title: 'Complete aqui', text: 'Escreva o telefone com DDD e salve.' }],
  'driver-app': [{ on: ['.page-head h1'], title: 'O código vem da fazenda', text: 'No aplicativo, toque no caminhão da tela de entrada e digite os 8 números.' }],
  'driver-trip': [{ on: ['guia:viagens-avisar', 'botao:Avisar da viagem', '.page-head h1'], title: 'Avise a fazenda', text: 'Quando houver viagem aberta, o botão de avisar fica junto dela.' }],
  'driver-tracking': [{ on: ['guia:viagens-lista', '.page-head h1'], title: 'O rastreio é no celular', text: 'Abra a viagem no aplicativo e permita usar a localização.' }],
  'two-step': [{ on: ['guia:perfil-duas-etapas', 'card:Verificação em duas etapas'], title: 'Ligue aqui', text: 'Tenha na mão o celular com um aplicativo autenticador.' }],
  client: [{ on: ['guia:cliente-cadastrar', 'botao:Cadastrar cliente'], title: 'O primeiro cliente', text: 'Tenha o nome e o e-mail de quem vai administrar.' }],
  'client-at-work': [{ on: ['.page .table-wrap', '.page-head h1'], title: 'Acompanhe aqui', text: 'A coluna Último registro mostra se o cliente já está usando.' }],
  team: [{ on: ['guia:pessoa-cadastrar', 'botao:Cadastrar pessoa'], title: 'Outra pessoa da equipe', text: 'Se você perder o acesso, ela devolve.' }],
};
