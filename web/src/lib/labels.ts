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
  CUSTODY_TRANSFERRED: 'Troca de custódia',
  GTA_REGISTERED: 'GTA informada',
  SLAUGHTER: 'Abate',
  DEATH: 'Morte',
  CARCASS_CREATED: 'Carcaça',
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
  CLOSED: 'Encerrado',
};

export const SHIPMENT_STATUS: Record<string, string> = {
  DRAFT: 'Rascunho',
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
  PAIRING_CODE_CREATED: 'gerou código de entrada para',
  DEVICE_UPDATED: 'alterou o aparelho',
  PROPERTY_CREATED: 'cadastrou a propriedade',
  CONFLICT_RESOLVED: 'resolveu a pendência',
};

export function label(map: Record<string, string>, code: string | null | undefined): string {
  return code ? map[code] ?? code : '—';
}
