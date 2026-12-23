import type { Area, Grant, Level, Limits } from './areas';
import type { LimitKey, Limits as PlanLimits, PlanView, Resource, State } from './plan';

/** Formatos devolvidos pela API. Números do Postgres (numeric) chegam como texto. */
export type Numeric = string | number | null;

export type Principal = {
  /** Teto do plano do cliente; não entra em `areas`. */
  plan?: PlanView;
  actorId: string;
  organizationId: string;
  organizationName: string;
  /** FOUNDATION é a própria plataforma. */
  organizationType: string;
  propertyId: string;
  propertyName: string;
  timeZone: string;
  name: string;
  email: string | null;
  /** Da própria pessoa; só algarismos. */
  phone: string | null;
  /** Verificação em duas etapas ligada. */
  twoStep: boolean;
  /** Papéis de partida; dentro de uma página, só os que valem na área dela. */
  roles: string[];
  permissions: string[];
  grants: Grant[];
  areas: Record<Area, Level>;
  /** Nomes que a pessoa conhece, inclusive os papéis que a organização criou. */
  roleNames: string[];
  /** Fazendas marcadas para a pessoa; nulo = todas. */
  propertyIds: string[] | null;
  /** Senha criada por outra pessoa: o site pede a troca antes de abrir. */
  mustChangePassword: boolean;
  /** Administrador da plataforma dentro da conta de um cliente. */
  support: { id: string; organizationName: string; reason: string; expiresAt: string } | null;
};

export type Animal = {
  animalId: string;
  officialAnimalId: string | null;
  sex: 'M' | 'F';
  breedCode: string | null;
  birthDate: string | null;
  rfidCode: string | null;
  /** Segundo chip do brinco de dupla frequência. */
  secondaryRfidCode: string | null;
  visualTagNumber: string | null;
  diet: string | null;
  bodyScore: Numeric;
  bodyScoreAt: string | null;
  lifecycleStatus: string | null;
  quarantined: boolean | null;
  herdLot: string | null;
  paddockId: string | null;
  damId: string | null;
  birthType?: string;
  /** Dia do desmame anotado. */
  weanedAt?: string | null;
  lastWeightKg: Numeric;
  lastWeightAt: string | null;
  gmdKgDay: Numeric;
  withdrawalUntil: string | null;
  /** Última dose de vacina marcada como contra brucelose. */
  brucellosisVaccinatedAt: string | null;
};

export type TimelineEvent = {
  eventId: string;
  eventType: string;
  occurredAt: string;
  recordedAt: string;
  payloadHash: string;
  corrected: boolean;
  correctionOf: string | null;
  actorName: string;
  payload: Record<string, unknown> | null;
  anchorStatus: string | null;
  blockchainTxId: string | null;
};

export type JournalEvent = {
  eventId: string;
  eventType: string;
  animalId: string | null;
  subjectId: string;
  occurredAt: string;
  recordedAt: string;
  sourceSystem: string;
  corrected: boolean;
  payloadHash: string;
  payload: Record<string, unknown> | null;
  actorName: string;
  deviceLabel: string | null;
  visualTagNumber: string | null;
  anchorStatus: string | null;
};

export type WeightRecord = {
  eventId: string;
  weightKg: Numeric;
  weightSource: string;
  occurredAt: string;
  valid: boolean;
};

export type Identifier = {
  id: string;
  type: string;
  rfidCode: string | null;
  visualTagNumber: string | null;
  officialNumber: string | null;
  active: boolean;
  linkedAt: string;
  unlinkedAt: string | null;
  unlinkReason: string | null;
};

export type Relation = {
  relation: 'DAM' | 'OFFSPRING';
  animalId: string;
  visualTagNumber: string | null;
  sex: string;
  breedCode: string | null;
};

export type Paddock = {
  id: string;
  name: string;
  version: number;
  areaHa: Numeric;
  geometry: { type: 'Polygon'; coordinates: [number, number][][] };
  animalCount: number;
  alertCount: number;
};

export type Product = {
  code: string;
  name: string;
  kind: 'VACCINE' | 'DEWORMER' | 'MEDICINE';
  active: boolean;
  activeIngredient: string | null;
  withdrawalSlaughterDays: number;
  withdrawalMilkDays: number;
  own: boolean;
  /** Doença que a vacina previne e o app acompanha; só vacina tem. */
  target: 'BRUCELLOSIS' | null;
};

export type Shipment = {
  shipmentId: string;
  originPropertyId: string;
  destinationPropertyId: string | null;
  originName: string;
  destinationName: string | null;
  /** Pasta em preparo pode ainda não ter. */
  purpose: string | null;
  vehiclePlate: string | null;
  gtaNumber: string | null;
  gtaUf: string | null;
  status: 'DRAFT' | 'DISPATCHED' | 'RECEIVED' | 'RECEIVED_WITH_DISCREPANCY' | 'CANCELLED';
  expectedArrival: string | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
  totalWeightKg: Numeric;
  animalCount: number;
  receivedCount: number;
  discrepancyCount: number;
  missingCount: number;
  destinationPartnerId: string | null;
  originMunicipality: string | null;
  originUf: string | null;
  destinationMunicipality: string | null;
  destinationUf: string | null;
  carrierName: string | null;
  carrierPartnerId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  /** Só a organização de origem recebe o motorista. */
  driverName: string | null;
  driverPhone: string | null;
  routeNote: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string | null;
  /** Só para a organização que expede; as outras recebem a lista vazia. */
  steps: ShipmentStep[];
  /** Passou da previsão e segue em viagem. */
  late: boolean;
  /** Guia que está valendo; as substituídas ficam no controle de GTA. */
  gta: {
    number: string;
    series: string;
    uf: string;
    issuedOn: string | null;
    validUntil: string | null;
    animalCount: number | null;
    documentId: string | null;
  } | null;
  lastCheckpoint: {
    kind: string; place: string; note: string | null; occurredAt: string;
    loadedCount?: number | null; expectedCount?: number | null;
  } | null;
};

export type ShipmentStep = {
  key: 'ANIMALS' | 'TRUCK' | 'GTA' | 'INVOICE' | 'LOADED' | 'DEPARTED';
  done: boolean;
  /** Sem ela o embarque não sai. */
  required: boolean;
  /** A fazenda dispensou em Ajustes. */
  optional: boolean;
  detail: string | null;
  warning: string | null;
};

export type ShipmentDetail = Omit<Shipment, 'animalCount' | 'receivedCount' | 'discrepancyCount' | 'missingCount' | 'totalWeightKg'> & {
  originLat: number | null;
  originLon: number | null;
  destinationLat: number | null;
  destinationLon: number | null;
  checkpoints: {
    id: string;
    kind: string;
    place: string;
    note: string | null;
    occurredAt: string;
    lat: number | null;
    lon: number | null;
    /** Só no carregamento. */
    loadedCount?: number | null;
    expectedCount?: number | null;
  }[];
  animals: {
    animalId: string;
    received: boolean | null;
    discrepancy: 'MISSING' | 'EXCESS' | null;
    lifecycleStatus: string | null;
    visualTagNumber: string | null;
    rfidCode: string | null;
    secondaryRfidCode: string | null;
    sex: 'M' | 'F' | null;
    lastWeightKg: number | null;
    /** Só em preparo: se subiu na última conferência. Nulo se ninguém conferiu animal por animal. */
    loaded: boolean | null;
    problem: 'GONE' | 'QUARANTINE' | 'WITHDRAWAL' | null;
    inOtherFolder: boolean;
  }[];
};

export type Dashboard = {
  herd: {
    animals: number;
    females: number;
    males: number;
    inWithdrawal: number;
    quarantined: number;
    inTransit: number;
    dead: number;
    withoutRfid: number;
    withoutOfficial: number;
    neverWeighed: number;
    withoutPaddock: number;
    averageWeightKg: Numeric;
    totalWeightKg: Numeric;
    averageGmd: Numeric;
  };
  shipments: { inTransit: number; withoutGta: number; withDiscrepancy: number } | null;
  activity: { day: string; count: number }[];
  eventTypes: { type: string; count: number }[];
  paddocks: { id: string; name: string; count: number }[];
  conflicts: number;
  devices: number;
  unprovenEvents: number;
};

export type Conflict = {
  /** De área que você não vê: o servidor manda só quem, quando e o tipo. */
  restricted?: boolean;
  id: string;
  event_id: string;
  conflict_type: string;
  created_at: string;
  code: string | null;
  status: string;
  resolvedAt: string | null;
  note: string | null;
  resolvedByName: string | null;
  deviceId: string;
  deviceLabel: string | null;
  deviceModel: string | null;
  deviceKind: 'MOBILE' | 'WEB';
  actorName: string | null;
  propertyName: string | null;
  visualTagNumber: string | null;
  /** Igual em pendências que são o mesmo registro repetido. */
  sameKey: string;
  detail: {
    detail?: string;
    eventType?: string;
    animalId?: string;
    actorId?: string;
    occurredAt?: string;
    payload?: Record<string, unknown>;
  };
};

export type ConflictDetail = Conflict & {
  system: {
    animal: {
      visualTagNumber: string | null; status: string; propertyName: string | null; paddockName: string | null;
      herdLot: string | null; lastWeightKg: number | null; lastWeightAt: string | null;
      quarantined: boolean; withdrawalUntil: string | null;
    } | null;
    holder: { animalId: string | null; visualTagNumber: string | null } | null;
    shipment: { id: string; status: string; dispatchedAt: string | null; receivedAt: string | null } | null;
  };
};

/** Aviso mandado pelo campo (`GET /notices`). */
/** Pedido de trabalho para a equipe; não é registro do rebanho. */
export type Task = {
  id: string;
  title: string;
  assigneeId: string | null;
  /** Nulo = qualquer um da fazenda. */
  assignee: string | null;
  paddockId: string | null;
  paddockName: string | null;
  animalId: string | null;
  visualTagNumber: string | null;
  dueOn: string;
  createdBy: string;
  doneBy: string | null;
  doneAt: string | null;
  late: boolean;
};

export type FieldNotice = {
  id: string;
  kind: string;
  note: string | null;
  occurredAt: string;
  reportedBy: string | null;
  animalId: string | null;
  visualTagNumber: string | null;
  paddockId: string | null;
  paddockName: string | null;
  status: 'OPEN' | 'RESOLVED';
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
  reportedById: string;
  replies: number;
};

/** Um aviso aberto: telefone só vem para quem cuida, e quem avisou não recebe o próprio. */
type Recorded = { id: string; occurredAt: string; recordedBy: string };
type AtPaddock = Recorded & { paddockId: string; paddockName: string };
export type PaddockCount = AtPaddock & { counted: number; expected: number | null; result: 'OK' | 'MISSING' | 'EXTRA' };
export type PaddockRound = AtPaddock & { waterOk: boolean; troughOk: boolean; fenceOk: boolean };
export type RainDay = Recorded & {
  day: string; mm: number;
  /** Outras leituras do mesmo dia, da mais nova para a mais antiga. Não somam. */
  earlier: { mm: number; recordedBy: string; recordedAt: string }[];
};
export type SupplyPlaced = AtPaddock & { product: 'SALT' | 'FEED' | 'OTHER'; sacks: number };
export type FieldRounds = { counts: PaddockCount[]; rounds: PaddockRound[]; rain: RainDay[]; supplies: SupplyPlaced[] };

export type NoticeDetail = FieldNotice & {
  place: { lat: number; lon: number; accuracyM: number | null } | null;
  propertyName: string;
  phone: string | null;
  mayCall: boolean;
  talk: { id: string; author: string; authorId: string; body: string; createdAt: string }[];
  hasPhoto: boolean;
  seenBy: { name: string; seenAt: string }[];
};

export type Property = {
  id: string;
  name: string;
  municipality: string | null;
  uf: string | null;
  stateRegistration: string | null;
  officialPropertyCode: string | null;
  animalCount: number;
  /** Ponto da sede; só a própria organização recebe. */
  lat: number | null;
  lon: number | null;
  active: boolean;
};

export type UiMode = 'management' | 'field' | 'operator' | 'technical';

export type Person = {
  id: string;
  name: string;
  email: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  /** Modo do aplicativo travado por quem administra; nulo = a pessoa escolhe. */
  uiMode: UiMode | null;
  /** Tudo o que alcança, inclusive o que vem de papel próprio. */
  roles: string[];
  readyRoles: string[];
  customRoleIds: string[];
  roleNames: string[];
  createdAt: string;
};

/** Pronto tem `code`; criado pela organização tem `id`. */
export type Role = {
  code?: string;
  id?: string;
  name: string;
  description: string | null;
  custom: boolean;
  baseRoles: string[];
  limits: Limits;
  areas: Record<Area, Level>;
  people: number;
};

export type Device = {
  id: string;
  label: string | null;
  model: string | null;
  kind: 'MOBILE' | 'WEB';
  status: 'ACTIVE' | 'BLOCKED' | 'REVOKED';
  lastSequence: number;
  enrolledAt: string;
  lastSeenAt: string | null;
  userName: string | null;
  userId: string | null;
  /** Desligado da conta: não conta no plano e precisa entrar de novo. */
  releasedAt: string | null;
  /** Versão do aplicativo no último registro enviado; nula antes do primeiro. */
  appVersion: string | null;
  /** A versão que a plataforma marcou como atual; nula se ainda não marcou. */
  currentVersion: string | null;
  outdated: boolean;
};

export type AuditEntry = {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetName: string | null;
  detail: Record<string, unknown> | null;
  at: string;
  actorName: string | null;
};

export type Anchor = {
  subjectId: string;
  payloadHash: string;
  chaincodeFn: string;
  txId: string | null;
  blockNumber: string | number | null;
  status: 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';
  attempt: number;
  endorsingOrgs: string[] | null;
  createdAt: string;
  confirmedAt: string | null;
  lastError: string | null;
  network: 'CURRENT_FABRIC' | 'OTHER_OR_SIMULATED';
  /** Passou só pelo gateway de simulação: nunca esteve numa rede. */
  simulated?: boolean;
  /** O que está guardado ainda dá o mesmo código; só na conferência. */
  intact?: boolean | null;
  /** Qual registro é; vem na lista dos últimos. */
  eventType?: string;
};

export type Verdict = {
  eventId: string;
  status: 'ACCEPTED' | 'REJECTED' | 'CONFLICT';
  duplicate?: boolean;
  code?: string;
  detail?: string;
  conflictId?: string;
};

/** Cadastros de apoio: `GET/POST /registry/<nome>` e `PATCH /registry/<nome>/:id`. */
export type Partner = {
  id: string;
  kind: 'SLAUGHTERHOUSE' | 'CARRIER' | 'AUCTION' | 'FARM' | 'OTHER';
  name: string;
  cnpj: string | null;
  municipality: string | null;
  uf: string | null;
  phone: string | null;
  inspectionCode: string | null;
  rntrc: string | null;
  rntrcValidUntil: string | null;
  lat: Numeric;
  lon: Numeric;
  notes: string | null;
  active: boolean;
  shipmentCount: number;
};

export type Vehicle = {
  id: string;
  plate: string;
  kind: 'TRUCK' | 'TRAILER' | 'SEMI_TRAILER' | 'PICKUP' | 'OTHER';
  description: string | null;
  capacityHead: number | null;
  carrierPartnerId: string | null;
  carrierName: string | null;
  licenseValidUntil: string | null;
  notes: string | null;
  active: boolean;
  /** Viagem aberta que usa este veículo agora. */
  openShipmentId: string | null;
};

export type Driver = {
  id: string;
  name: string;
  phone: string | null;
  licenseCategory: string | null;
  licenseValidUntil: string | null;
  autonomous: boolean;
  rntrc: string | null;
  rntrcValidUntil: string | null;
  carrierPartnerId: string | null;
  carrierName: string | null;
  notes: string | null;
  active: boolean;
  openShipmentId: string | null;
};

export type StoredDocument = {
  id: string;
  documentClass: 'GTA' | 'HEALTH_CERTIFICATE' | 'EXAM_REPORT' | 'PRESCRIPTION' | 'INVOICE'
    | 'PHOTO' | 'LICENSE' | 'SLAUGHTER_REPORT' | 'OTHER';
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  number: string | null;
  issuer: string | null;
  issuedOn: string | null;
  validUntil: string | null;
  previousVersionId: string | null;
  /** Lido do XML da nota fiscal. */
  extracted: {
    number: string;
    series: string;
    accessKey: string | null;
    issuedOn: string;
    totalValue: number;
    headCount: number | null;
    recipientName: string | null;
    authorized: boolean;
  } | null;
  /** Existe versão mais nova deste documento. */
  replaced: boolean;
  createdByName: string;
  createdAt: string;
  links: { subjectType: 'ANIMAL' | 'SHIPMENT' | 'PROPERTY'; subjectId: string; label: string }[];
};

export type Client = {
  id: string;
  legalName: string;
  tradeName: string | null;
  cnpj: string | null;
  phone: string | null;
  email: string | null;
  municipality: string | null;
  uf: string | null;
  type: 'PRODUCER' | 'SLAUGHTERHOUSE';
  status: 'ACTIVE' | 'SUSPENDED';
  note: string | null;
  suspendedAt: string | null;
  suspendReason: string | null;
  supportAllowed: boolean;
  createdAt: string;
  properties: number;
  people: number;
  animals: number;
  lastRecordAt: string | null;
  planId: string | null;
  pendingFarms: number;
  /** O que falta para o cliente usar de verdade; vem pronto da API. */
  setup: { key: string; label: string; done: boolean }[];
  billing: { dueOn: string | null; days: number | null; noticeDays: number; note: string | null; state: 'NONE' | 'OK' | 'DUE_SOON' | 'OVERDUE' };
  health: { phones: number; silentDays: number; idlePhones: number; openRefusals: number; outdatedPhones: number; storageBytes: number };
  plan: { name: string | null; expiresOn: string | null; expired: boolean; limits: PlanLimits };
  usage: Record<LimitKey, number>;
};

export type SupportSession = {
  id: string;
  organizationId: string;
  organizationName: string;
  adminName: string;
  reason: string;
  startedAt: string;
  expiresAt: string;
  endedAt: string | null;
  open: boolean;
};

export type ClientDetail = Client & {
  overrides: { features?: Partial<Record<Resource, State>>; limits?: Partial<PlanLimits> };
  reason: string | null;
  resources: { key: Resource; label: string; state: State; open: boolean }[];
  history: { from: string; to: string | null; plan: string | null; reason: string | null; expiresOn: string | null; by: string }[];
  outside: { resource: Resource; label: string; count: number }[];
  admins: { id: string; name: string; email: string | null; phone: string | null; status: 'ACTIVE' | 'SUSPENDED' }[];
  support: SupportSession[];
};
