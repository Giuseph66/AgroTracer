/** Formatos devolvidos pela API. Números do Postgres (numeric) chegam como texto. */
export type Numeric = string | number | null;

export type Principal = {
  actorId: string;
  organizationId: string;
  propertyId: string;
  propertyName: string;
  timeZone: string;
  name: string;
  email: string | null;
  roles: string[];
  permissions: string[];
};

export type Animal = {
  animalId: string;
  officialAnimalId: string | null;
  sex: 'M' | 'F';
  breedCode: string | null;
  birthDate: string | null;
  rfidCode: string | null;
  visualTagNumber: string | null;
  lifecycleStatus: string | null;
  quarantined: boolean | null;
  herdLot: string | null;
  paddockId: string | null;
  damId: string | null;
  lastWeightKg: Numeric;
  lastWeightAt: string | null;
  gmdKgDay: Numeric;
  withdrawalUntil: string | null;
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
};

export type Shipment = {
  shipmentId: string;
  originPropertyId: string;
  destinationPropertyId: string | null;
  originName: string;
  destinationName: string | null;
  purpose: string;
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
};

export type ShipmentDetail = Omit<Shipment, 'animalCount' | 'receivedCount' | 'discrepancyCount' | 'missingCount' | 'totalWeightKg'> & {
  animals: {
    animalId: string;
    received: boolean | null;
    discrepancy: 'MISSING' | 'EXCESS' | null;
    lifecycleStatus: string | null;
    visualTagNumber: string | null;
    rfidCode: string | null;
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
    weighedLongAgo: number;
    withoutPaddock: number;
    averageWeightKg: Numeric;
    totalWeightKg: Numeric;
    averageGmd: Numeric;
  };
  shipments: { inTransit: number; withoutGta: number; withDiscrepancy: number };
  activity: { day: string; count: number }[];
  eventTypes: { type: string; count: number }[];
  paddocks: { id: string; name: string; count: number }[];
  conflicts: number;
  devices: number;
  silentDevices: number;
  unprovenEvents: number;
};

export type Conflict = {
  id: string;
  event_id: string;
  conflict_type: string;
  created_at: string;
  code: string | null;
  detail: {
    detail?: string;
    eventType?: string;
    animalId?: string;
    actorId?: string;
    occurredAt?: string;
    payload?: Record<string, unknown>;
  };
};

export type Property = {
  id: string;
  name: string;
  municipality: string | null;
  uf: string | null;
  stateRegistration: string | null;
  officialPropertyCode: string | null;
  animalCount: number;
};

export type Person = {
  id: string;
  name: string;
  email: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  roles: string[];
  createdAt: string;
};

export type Role = { code: string; name: string; description: string };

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
};

export type Verdict = {
  eventId: string;
  status: 'ACCEPTED' | 'REJECTED' | 'CONFLICT';
  duplicate?: boolean;
  code?: string;
  detail?: string;
  conflictId?: string;
};
