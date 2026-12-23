/** Palavras de trabalho para os códigos do sistema (AGENTS §2.5.7). */

export const EVENTS: Record<string, string> = {
  REGISTER_ANIMAL: 'Cadastro do animal',
  LINK_IDENTIFIER: 'Brinco ou chip colocado',
  REIDENTIFICATION: 'Troca de brinco',
  CORRECT_REGISTRATION: 'Correção do cadastro',
  WEIGHING: 'Pesagem',
  LOT_CHANGE: 'Troca de lote',
  PADDOCK_CHANGE: 'Troca de pasto',
  DIET_CHANGE: 'Troca de dieta',
  BODY_SCORE: 'Escore corporal',
  VACCINATION: 'Vacinação',
  EXAM: 'Exame',
  DIAGNOSIS: 'Diagnóstico',
  TREATMENT: 'Tratamento',
  WITHDRAWAL_PERIOD: 'Carência',
  QUARANTINE: 'Quarentena',
  RELEASE: 'Fim da quarentena',
  BREEDING: 'Cobertura',
  INSEMINATION: 'Inseminação',
  PREGNANCY_CHECK: 'Exame de prenhez',
  CALVING: 'Parto',
  OFFSPRING_LINK: 'Vínculo mãe e cria',
  PROPERTY_ENTRY: 'Entrada na propriedade',
  PROPERTY_EXIT: 'Saída da propriedade',
  SHIPMENT_DISPATCHED: 'Embarque',
  SHIPMENT_RECEIVED: 'Recebimento de embarque',
  SHIPMENT_CANCELLED: 'Embarque cancelado',
  SHIPMENT_CHECKPOINT: 'Aviso da viagem',
  FIELD_NOTICE: 'Aviso do campo',
  TROUGH_READING: 'Leitura de cocho',
  PADDOCK_COUNT: 'Contagem do pasto',
  PADDOCK_ROUND: 'Ronda do pasto',
  RAIN_READING: 'Chuva',
  HEAT_OBSERVED: 'Cio',
  WEANING: 'Desmame',
  SUPPLY_PLACED: 'Sal ou ração no cocho',
  CUSTODY_TRANSFERRED: 'Troca de custódia',
  GTA_REGISTERED: 'GTA informada',
  SLAUGHTER: 'Abate',
  DEATH: 'Morte',
  CARCASS_CREATED: 'Carcaça',
  CUT_LOT_CREATED: 'Lote de cortes',
  DOCUMENT_ATTACHED: 'Documento anexado',
  CORRECTED: 'Correção',
};

export const BREEDS: Record<string, string> = {
  NELORE: 'Nelore',
  ABERDEEN: 'Aberdeen',
  ANGUS: 'Angus',
  BRAHMAN: 'Brahman',
  GIR: 'Gir',
  GUZERA: 'Guzerá',
  GIROLANDO: 'Girolando',
  HOLSTEIN: 'Holandês',
  CROSSBRED: 'Cruzado',
};

export const STATUS: Record<string, string> = {
  ACTIVE: 'Na fazenda',
  QUARANTINED: 'Em quarentena',
  IN_TRANSIT: 'Em viagem',
  SLAUGHTERED: 'Abatido',
  DEAD: 'Morto',
  CLOSED: 'Saiu da fazenda',
};

export const SHIPMENT_STATUS: Record<string, string> = {
  DRAFT: 'Em preparo',
  DISPATCHED: 'Em viagem',
  RECEIVED: 'Recebido',
  RECEIVED_WITH_DISCREPANCY: 'Recebido com diferença',
  CANCELLED: 'Cancelado',
};

export const DEATH_CAUSES: Record<string, string> = {
  DISEASE: 'Doença',
  ACCIDENT: 'Acidente',
  PREDATION: 'Ataque de bicho',
  EUTHANASIA: 'Sacrifício',
  UNKNOWN: 'Não sei',
};

export const TAG_REASONS: Record<string, string> = {
  LOST: 'Caiu ou perdeu',
  DAMAGED: 'Quebrou ou apagou',
  RECALL: 'Recolhido pelo fabricante',
  UPGRADE: 'Troca por modelo novo',
  ERROR: 'Foi colocado errado',
};

export const PRODUCT_KINDS: Record<string, string> = {
  VACCINE: 'Vacina',
  DEWORMER: 'Vermífugo',
  MEDICINE: 'Remédio',
};

export const PURPOSES: Record<string, string> = {
  ABATE: 'Abate',
  VENDA: 'Venda',
  MANEJO: 'Manejo',
  ENGORDA: 'Engorda',
  REPRODUCAO: 'Reprodução',
  LEILAO: 'Leilão',
  EXPOSICAO: 'Exposição',
  TRANSFERENCIA: 'Transferência',
  OTHER: 'Outro',
};

export const EXAM_TYPES: Record<string, string> = {
  BRUCELLOSIS: 'Brucelose',
  TUBERCULOSIS: 'Tuberculose',
  FMD: 'Febre aftosa',
  ANEMIA: 'Anemia',
  PARASITE: 'Parasitas',
  BLOOD: 'Sangue',
  OTHER: 'Outro exame',
};

export const EXAM_RESULTS: Record<string, string> = {
  PENDING: 'Esperando resultado',
  NEGATIVE: 'Negativo',
  POSITIVE: 'Positivo',
  INCONCLUSIVE: 'Não deu para concluir',
};

export const PREGNANCY_RESULTS: Record<string, string> = {
  PREGNANT: 'Prenhe',
  OPEN: 'Vazia',
  UNCERTAIN: 'Não deu para saber',
};

export const CHECKPOINTS: Record<string, string> = {
  PASSED: 'Passou por aqui',
  STOPPED: 'Parou',
  RESUMED: 'Seguiu viagem',
  PROBLEM: 'Problema',
  NEAR: 'Está chegando',
  LOADED: 'Caminhão carregado',
};

/** Por que parou ou o que deu errado: os mesmos códigos e palavras do aplicativo. */
export const CHECKPOINT_REASONS: Record<string, Record<string, string>> = {
  STOPPED: {
    SLEEP: 'Dormir', MEAL: 'Comer', FUEL: 'Abastecer', CATTLE: 'Ver o gado', INSPECTION: 'Fiscalização',
    BREAKDOWN: 'Defeito no caminhão', REST: 'Descansar', OTHER: 'Outro motivo',
  },
  PROBLEM: { BREAKDOWN: 'Caminhão quebrou', ANIMAL_DOWN: 'Animal caiu ou se machucou', ROAD_CLOSED: 'Estrada fechada', OTHER: 'Outro problema' },
};

export const reasonText = (kind: unknown, reason: unknown) =>
  CHECKPOINT_REASONS[String(kind)]?.[String(reason)] ?? '';

export const NOTICE_KINDS: Record<string, string> = {
  SICK: 'Animal doente',
  FOUND_DEAD: 'Achei morto',
  MISSING: 'Sumiu',
  LOST_TAG: 'Brinco caiu',
  NO_WATER: 'Falta água',
  BROKEN_FENCE: 'Cerca caída',
  OTHER: 'Outra coisa',
};

export const PARTNER_KINDS: Record<string, string> = {
  SLAUGHTERHOUSE: 'Frigorífico',
  CARRIER: 'Transportadora',
  AUCTION: 'Leilão',
  FARM: 'Fazenda de fora',
  OTHER: 'Outro',
};

export const VEHICLE_KINDS: Record<string, string> = {
  TRUCK: 'Caminhão',
  TRAILER: 'Reboque',
  SEMI_TRAILER: 'Carreta',
  PICKUP: 'Caminhonete',
  OTHER: 'Outro',
};

export const DOCUMENT_CLASSES: Record<string, string> = {
  GTA: 'GTA',
  HEALTH_CERTIFICATE: 'Atestado',
  EXAM_REPORT: 'Laudo de exame',
  PRESCRIPTION: 'Receita',
  INVOICE: 'Nota fiscal',
  PHOTO: 'Foto',
  LICENSE: 'Licença',
  SLAUGHTER_REPORT: 'Romaneio de abate',
  OTHER: 'Outro',
};

export const WEIGHT_SOURCES: Record<string, string> = {
  SCALE: 'Balança',
  MANUAL: 'Digitado',
  ESTIMATED: 'Estimado',
};

/** O que cada recusa quer dizer para quem vai resolver. */
export const PROBLEMS: Record<string, { title: string; fix: string }> = {
  IDENTIFIER_TAKEN: {
    title: 'Este brinco já está em outro animal',
    fix: 'Confira o número no animal. Se o brinco mudou de dono, registre a troca de brinco.',
  },
  PROPERTY_INACTIVE: {
    title: 'A fazenda está desativada',
    fix: 'Confira em qual fazenda o fato aconteceu e registre lá. Para usar esta de novo, peça a reativação em Propriedades.',
  },
  ORDER_VIOLATION: {
    title: 'Registro fora de ordem no aparelho',
    fix: 'O mesmo número de registro foi usado duas vezes neste aparelho. Registre de novo o que faltou.',
  },
  SUBJECT_UNKNOWN: {
    title: 'Animal ou embarque não encontrado',
    fix: 'O animal não está cadastrado nesta fazenda. Cadastre-o e registre de novo.',
  },
  SUBJECT_CLOSED: {
    title: 'O animal já saiu do rebanho',
    fix: 'Consta como morto ou abatido. Confira se o número do brinco está certo.',
  },
  'ERR-MOV-001': {
    title: 'Animal não pode ser movimentado agora',
    fix: 'Está em viagem, em quarentena ou em carência. Veja a ficha dele.',
  },
  'ERR-MOV-003': {
    title: 'Embarque já foi encerrado',
    fix: 'Confira se era este mesmo o embarque.',
  },
  'ERR-AUTH-403': {
    title: 'Seu papel não permite este registro',
    fix: 'Peça a quem tem o papel certo, ou mude o papel em Pessoas.',
  },
  'ERR-EVT-DATA': {
    title: 'Falta um dado ou ele está errado',
    fix: 'Confira os campos e registre de novo.',
  },
  'ERR-MOV-006': {
    title: 'Este embarque já foi registrado',
    fix: 'Veja em Embarques antes de montar outro.',
  },
  'ERR-MOV-005': {
    title: 'Só a fazenda de destino recebe este embarque',
    fix: 'Troque para a fazenda de destino no alto da tela, ou peça a quem está lá para conferir.',
  },
  'ERR-MOV-007': {
    title: 'O destino do embarque não está certo',
    fix: 'Escolha uma fazenda do sistema ou um parceiro cadastrado, só um dos dois.',
  },
  'ERR-MOV-008': {
    title: 'Parceiro, veículo ou motorista fora do cadastro',
    fix: 'Confira em Parceiros e em Frota se ele está ativo.',
  },
  'ERR-MOV-009': {
    title: 'Faltam dados para o embarque sair',
    fix: 'Abra a pasta do embarque e complete o que está faltando.',
  },
  'ERR-MOV-010': {
    title: 'Um dos animais marcados não está mais na pasta',
    fix: 'A lista mudou enquanto você conferia. Confira de novo.',
  },
  'ERR-GTA-001': {
    title: 'Esta GTA já está em outro embarque',
    fix: 'Confira o número, a série e o estado na guia de papel.',
  },
  'ERR-REP-001': {
    title: 'O sexo do animal não combina com este registro',
    fix: 'Confira o brinco. Se o cadastro está errado, corrija o sexo na ficha.',
  },
  'ERR-SAN-004': {
    title: 'A quarentena já está assim',
    fix: 'Abra a ficha do animal e confira a situação dele.',
  },
  'ERR-SAN-005': {
    title: 'Este exame já tem resultado',
    fix: 'Abra a lista de exames e confira.',
  },
  'ERR-FRI-001': {
    title: 'O animal não está pronto para este registro',
    fix: 'Confira se ele foi recebido e se o abate já foi registrado.',
  },
  'ERR-FRI-002': {
    title: 'Animal em quarentena ou em carência na data do abate',
    fix: 'Confira a data do abate e a ficha do animal.',
  },
  'ERR-FRI-003': {
    title: 'Este animal já tem carcaça registrada',
    fix: 'Cada animal tem uma carcaça só. Confira o brinco.',
  },
  'ERR-POS-001': {
    title: 'Os cortes pesam mais do que as carcaças',
    fix: 'Confira o peso do lote e quais carcaças entraram nele.',
  },
  'ERR-POS-002': {
    title: 'Carcaça não encontrada',
    fix: 'Escolha de novo as carcaças deste lote.',
  },
  'ERR-DOC-001': {
    title: 'Documento não encontrado',
    fix: 'Envie o arquivo de novo e tente outra vez.',
  },
  'ERR-ANI-008': {
    title: 'O sexo deste animal não pode mudar',
    fix: 'Ele já tem cria ou registro de reprodução.',
  },
  'ERR-ANI-009': {
    title: 'O animal já tem número oficial',
    fix: 'O número oficial não se troca depois de gravado.',
  },
  'ERR-IDF-002': {
    title: 'Número oficial fora do padrão',
    fix: 'Ele começa com 076 e tem 15 números ao todo.',
  },
  'ERR-REP-002': {
    title: 'A fêmea não está na fazenda',
    fix: 'Cio só se anota em fêmea que está no pasto. Confira o brinco.',
  },
  'ERR-MAN-002': {
    title: 'Este animal já foi desmamado',
    fix: 'Não precisa anotar de novo. Se o brinco estiver trocado, confira o animal.',
  },
  'ERR-MAN-001': {
    title: 'Escore corporal fora da faixa',
    fix: 'Use de 1 a 5, de meio em meio.',
  },
  'ERR-IDF-003': {
    title: 'Faltou dizer o que mudou no brinco',
    fix: 'Informe o brinco antigo, o número novo e o motivo da troca.',
  },
  'ERR-IDF-004': {
    title: 'O brinco antigo já não estava valendo',
    fix: 'Abra a ficha do animal e confira qual brinco está ativo.',
  },
  'ERR-COR-002': {
    title: 'Este registro já foi corrigido',
    fix: 'Abra a ficha e corrija a correção mais recente.',
  },
};

// Cópia dos nomes do catálogo da API: nem todo papel pode consultar /admin/roles.
export const ROLES: Record<string, string> = {
  OPER: 'Operador de curral',
  PROD: 'Produtor / gestor',
  TECN: 'Técnico agropecuário',
  VETE: 'Veterinário',
  CERT: 'Certificador',
  TRAN: 'Transportador',
  FRIG: 'Operador de frigorífico',
  AUDI: 'Auditor',
  ADMO: 'Administrador da organização',
  ADMP: 'Administrador da plataforma',
  PUBL: 'Consulta pública',
};

export const AUDIT: Record<string, string> = {
  USER_CREATED: 'cadastrou a pessoa',
  USER_ACCESS_UPDATED: 'mudou o acesso de',
  SITE_ENTERED: 'entrou no site',
  ROLE_CREATED: 'criou o papel',
  ROLE_UPDATED: 'mudou o papel',
  ROLE_ARCHIVED: 'excluiu o papel',
  PAIRING_CODE_CREATED: 'gerou código de entrada para',
  DEVICE_UPDATED: 'alterou o aparelho',
  DEVICE_RELEASED: 'desligou da conta o aparelho',
  PHONE_RELEASED: 'liberou a vaga de celular de',
  DEVICE_REFUSED: 'tentou entrar no aparelho bloqueado',
  PROPERTY_CREATED: 'cadastrou a propriedade',
  PLAN_CREATED: 'criou o plano',
  PLAN_UPDATED: 'alterou o plano',
  PLAN_ARCHIVED: 'tirou da lista o plano',
  CLIENT_PLAN_CHANGED: 'mudou o plano de',
  FARM_REQUESTED: 'pediu autorização para a fazenda',
  FARM_APPROVED: 'autorizou a fazenda',
  FARM_DENIED: 'recusou o pedido da fazenda',
  CONFLICT_RESOLVED: 'resolveu a pendência',
  SHIPMENT_DRAFT_CREATED: 'abriu a pasta do embarque',
  SHIPMENT_DRAFT_DISCARDED: 'descartou a pasta do embarque',
  FIELD_NOTICE_RESOLVED: 'resolveu o aviso',
  TASK_CREATED: 'criou a tarefa',
  TASK_CHANGED: 'mudou a tarefa',
  TASK_CANCELLED: 'cancelou a tarefa',
  TASK_DONE: 'marcou como feita a tarefa',
  PARTNER_CREATED: 'cadastrou o parceiro',
  PARTNER_UPDATED: 'alterou o parceiro',
  PARTNER_NOTE_CREATED: 'anotou um combinado com',
  PARTNER_NOTE_CORRECTED: 'corrigiu um combinado com',
  PARTNER_NOTE_CLOSED: 'encerrou um combinado com',
  VEHICLE_CREATED: 'cadastrou o veículo',
  VEHICLE_UPDATED: 'alterou o veículo',
  DRIVER_CREATED: 'cadastrou o motorista',
  DRIVER_UPDATED: 'alterou o motorista',
  DRIVER_MERGED: 'juntou cadastros repetidos do motorista',
  DOCUMENT_STORED: 'guardou o documento',
  INVOICE_DRAFT_CREATED: 'criou o rascunho de',
  INVOICE_DRAFT_UPDATED: 'mudou o rascunho de',
  INVOICE_DRAFT_DISCARDED: 'excluiu o rascunho de',
  HEALTH_PROTOCOL_CREATED: 'criou a regra do calendário',
  HEALTH_PROTOCOL_UPDATED: 'alterou a regra do calendário',
  PROPERTY_UPDATED: 'alterou a propriedade',
  ORGANIZATION_UPDATED: 'alterou os dados da organização',
  SETTINGS_UPDATED: 'mudou os ajustes da organização',
  PASSWORD_CHANGED: 'trocou a própria senha',
  BACKUP_EXPORTED: 'baixou a cópia dos dados',
  DOCUMENT_READ: 'abriu o documento',
  CLIENT_CREATED: 'cadastrou o cliente',
  RELEASE_MARKED: 'marcou a versão atual do aplicativo',
  ANNOUNCEMENT_PUBLISHED: 'publicou o comunicado',
  ANNOUNCEMENT_WITHDRAWN: 'tirou do ar o comunicado',
  BILLING_CHANGED: 'mudou o vencimento da cobrança de',
  BILLING_PAID: 'registrou o pagamento de',
  HELP_OPENED: 'pediu ajuda sobre',
  HELP_CLOSED: 'encerrou o pedido de ajuda',
  LOGO_CHANGED: 'trocou o logotipo',
  LOGO_REMOVED: 'tirou o logotipo',
  CLIENT_UPDATED: 'alterou o cadastro do cliente',
  CLIENT_SUSPENDED: 'suspendeu o cliente',
  CLIENT_REACTIVATED: 'reativou o cliente',
  SUPPORT_STARTED: 'entrou como suporte',
  SUPPORT_ENDED: 'saiu do suporte',
  SUPPORT_CLOSED_BY_REQUEST: 'encerrou o acesso do suporte em',
  SUPPORT_ALLOWED: 'liberou o acesso do suporte',
  SUPPORT_BLOCKED: 'fechou o acesso do suporte',
  API_KEY_CREATED: 'criou a chave de integração',
  API_KEY_REVOKED: 'cancelou a chave de integração',
  PROFILE_UPDATED: 'mudou os próprios dados',
  SESSIONS_ENDED: 'saiu da conta nos outros aparelhos',
  CLIENT_ADMIN_PASSWORD_RESET: 'criou uma senha provisória para um administrador',
  CATALOG_PRODUCT_CREATED: 'cadastrou o produto',
  CATALOG_PRODUCT_UPDATED: 'alterou o produto',
  TWO_STEP_ENABLED: 'ligou a verificação em duas etapas',
  TWO_STEP_DISABLED: 'desligou a própria verificação em duas etapas',
  PLATFORM_ADMIN_SET: 'recebeu o acesso de administrador da plataforma pelo terminal',
};

export function label(map: Record<string, string>, code: string | null | undefined): string {
  return code ? map[code] ?? code : '—';
}

/** O que se viu no cio (Doc 5 §4.11.1). */
export const HEAT_SIGNS: Record<string, string> = {
  STANDING: 'Deixa montar',
  MOUNTING: 'Monta nas outras',
  MUCUS: 'Corrimento claro',
  RESTLESS: 'Inquieta, berrando',
};

export const SUPPLY_PRODUCTS: Record<string, string> = { SALT: 'Sal', FEED: 'Ração', OTHER: 'Outro' };
