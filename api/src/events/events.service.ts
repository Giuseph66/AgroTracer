import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createPublicKey, verify as verifySignature } from 'node:crypto';

import { EVENT_AREA } from '../auth/access';
import { eventBlocked, hiddenFor, PlanView } from '../plans/plan';
import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF } from '../auth/require-role';
import { payloadHash as computeHash } from './canonical';
import { EventEnvelopeDto, EventType, EventVerdict } from './event.dto';
import { CorrectionRace, EventsRepository, MovementRace, RecordingFarm, StoredVerdict } from './events.repository';
import {
  checkDispatch, checkFolder, checkOperationRules, OFFICIAL_NUMBER, officialHint, SHIPMENT_PURPOSES, WEANED_ALREADY,
} from './operation-rules';
import { OperationsRepository } from './operations.repository';
import { SettingsService } from '../settings/settings.service';

/** Tolerância de relógio adiantado antes de marcar TIME_SUSPECT (Doc 8 §9). */
const CLOCK_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** Faixas de peso plausíveis por categoria (Doc 5 §4.3). */
const WEIGHT_MIN_KG = 15;
const WEIGHT_MAX_KG = 1500;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Causas de óbito do Doc 5 §4.8. */
const DEATH_CAUSES = new Set([
  'DISEASE', 'ACCIDENT', 'PREDATION', 'UNKNOWN', 'EUTHANASIA',
]);

/** Situações em que o ciclo do animal terminou (R14). */
const CLOSED_STATUS = ['SLAUGHTERED', 'DEAD', 'CLOSED'];

const FIELD_ROLES = ['OPER', 'PROD', 'TECN'];
const HERD_ROLES = [...FIELD_ROLES, 'VETE'];

/**
 * Quem cria cada fato (Doc 7 §3), em qualquer canal: a tela que esconde o botão
 * não é barreira. Óbito e atos privativos têm regra e código próprios abaixo.
 * Tipo ausente daqui não tem tela nem integração e é recusado.
 */
const EVENT_ROLES: Partial<Record<EventType, string[]>> = {
  REGISTER_ANIMAL: HERD_ROLES,
  LINK_IDENTIFIER: HERD_ROLES,
  CORRECT_REGISTRATION: ['PROD', 'TECN'],
  REIDENTIFICATION: FIELD_ROLES,
  WEIGHING: ['OPER', 'TECN'],
  LOT_CHANGE: HERD_ROLES,
  PADDOCK_CHANGE: HERD_ROLES,
  DIET_CHANGE: HERD_ROLES,
  BODY_SCORE: HERD_ROLES,
  VACCINATION: HERD_ROLES,
  EXAM: ['TECN', 'VETE'],
  WITHDRAWAL_PERIOD: ['TECN', 'VETE'],
  BREEDING: HERD_ROLES,
  INSEMINATION: HERD_ROLES,
  PREGNANCY_CHECK: HERD_ROLES,
  CALVING: HERD_ROLES,
  OFFSPRING_LINK: HERD_ROLES,
  PROPERTY_ENTRY: FIELD_ROLES,
  PROPERTY_EXIT: FIELD_ROLES,
  SHIPMENT_DISPATCHED: FIELD_ROLES,
  SHIPMENT_RECEIVED: [...FIELD_ROLES, 'FRIG'],
  SHIPMENT_CANCELLED: ['PROD', 'TECN'],
  // Motorista só da viagem dele: a regra do tipo confere (Doc 7 §3).
  SHIPMENT_CHECKPOINT: [...FIELD_ROLES, 'TRAN'],
  GTA_REGISTERED: FIELD_ROLES,
  // O produtor informa o abate de gado que entregou a um parceiro de fora do
  // sistema, com o romaneio na mão (Doc 22); a regra do tipo confere isso.
  SLAUGHTER: ['FRIG', 'PROD'],
  CARCASS_CREATED: ['FRIG', 'PROD'],
  CUT_LOT_CREATED: ['FRIG'],
  DOCUMENT_ATTACHED: [...HERD_ROLES, 'FRIG', 'ADMO'],
  CORRECTED: FIELD_ROLES,
  FIELD_NOTICE: HERD_ROLES,
  TROUGH_READING: HERD_ROLES,
  PADDOCK_COUNT: HERD_ROLES,
  PADDOCK_ROUND: HERD_ROLES,
  RAIN_READING: HERD_ROLES,
  HEAT_OBSERVED: HERD_ROLES,
  WEANING: HERD_ROLES,
  SUPPLY_PLACED: HERD_ROLES,
};

/** Fatos que não são de um animal só; todos os outros exigem `animalId`. */
const WITHOUT_ANIMAL = new Set<EventType>([
  EventType.REGISTER_ANIMAL, // identidade vem no subjectId
  EventType.SHIPMENT_DISPATCHED,
  EventType.SHIPMENT_RECEIVED,
  EventType.SHIPMENT_CANCELLED,
  EventType.SHIPMENT_CHECKPOINT,
  EventType.CUT_LOT_CREATED,
  EventType.GTA_REGISTERED,
  EventType.DOCUMENT_ATTACHED,
  EventType.FIELD_NOTICE,
  EventType.TROUGH_READING,
  EventType.PADDOCK_COUNT,
  EventType.PADDOCK_ROUND,
  EventType.RAIN_READING,
  EventType.SUPPLY_PLACED,
]);

/** Eventos aceitos mesmo com o ciclo do animal encerrado (R14). */
const ALLOWED_AFTER_CLOSE = new Set<string>([
  'DOCUMENT_ATTACHED',
  'CORRECTED',
  'CARCASS_CREATED',
  'RECORD_CLOSED',
  'FIELD_NOTICE',
]);

type IngestContext = {
  syncJobId?: string;
  clockSkewMs?: number;
  serverSigned?: boolean;
  /** Fazendas de quem tem acesso marcado; ausente = todas. */
  farms?: string[];
  /** Plano de quem manda do celular: o que estiver fora é aceito e contado. */
  plan?: PlanView;
};

@Injectable()
export class EventsService {
  private readonly log = new Logger(EventsService.name);

  constructor(
    private readonly repo: EventsRepository,
    private readonly operations: OperationsRepository,
    private readonly settings: SettingsService,
  ) {}

  async ingestBatch(
    deviceId: string,
    events: EventEnvelopeDto[],
    clockSkewMs?: number,
    farms?: string[],
    plan?: PlanView,
  ): Promise<{ syncJobId: string; results: EventVerdict[] }> {
    const syncJobId = await this.repo.createSyncJob(
      deviceId,
      events.length,
      clockSkewMs,
    );

    // R27: a ordem vinculante é a sequência do dispositivo, não a do JSON.
    const ordered = [...events].sort(
      (a, b) => a.deviceSequence - b.deviceSequence,
    );

    const results: EventVerdict[] = [];
    for (const e of ordered) {
      results.push(await this.ingestOne(e, { syncJobId, clockSkewMs, farms, plan }));
    }

    await this.repo.closeSyncJob(syncJobId, {
      accepted: results.filter((r) => r.status === 'ACCEPTED').length,
      rejected: results.filter((r) => r.status === 'REJECTED').length,
      conflicts: results.filter((r) => r.status === 'CONFLICT').length,
    });

    return { syncJobId, results };
  }

  async verdict(eventId: string): Promise<EventVerdict | undefined> {
    const seen = await this.repo.findVerdict(eventId);
    return seen ? { ...stripInternal(seen), duplicate: true } : undefined;
  }

  /**
   * Pipeline de ingestão (Doc 9 §4.4), na ordem: dedup → dispositivo →
   * sequência → assinatura → hash → sujeito → regras de negócio → persistência.
   * Cada etapa que reprova devolve veredicto persistido, para que o reenvio
   * do mesmo eventId responda idêntico (R23).
   */
  async ingestOne(
    e: EventEnvelopeDto,
    ctx: IngestContext = {},
  ): Promise<EventVerdict> {
    // 1. Dedup primário por eventId (R22): reenvio devolve o original.
    const seen = await this.repo.findVerdict(e.eventId);
    if (seen) return { ...stripInternal(seen), duplicate: true };

    try {
      return await this.process(e, ctx);
    } catch (error) {
      if (error instanceof CorrectionRace) {
        return this.reject(e, ctx, {
          status: 'CONFLICT',
          code: 'ERR-COR-002',
          detail: 'evento já corrigido; corrija a correção mais recente',
        });
      }
      if (error instanceof MovementRace) {
        return this.reject(e, ctx, {
          status: 'CONFLICT',
          code: 'ERR-MOV-003',
          detail: 'outro registro mudou este gado ou este embarque ao mesmo tempo; confira e registre de novo',
        });
      }
      const failure = dataFailure(error);
      // Dado que o banco recusa recusaria sempre: sem veredicto, o lote inteiro
      // cairia em 500 e a fila do aparelho repetiria para sempre.
      if (!failure) throw error;
      return this.reject(e, ctx, failure);
    }
  }

  private async process(
    e: EventEnvelopeDto,
    ctx: IngestContext,
  ): Promise<EventVerdict> {
    // 2. Dispositivo registrado e ativo (R25, R40).
    const device = await this.repo.findDevice(e.deviceId);
    if (!device || device.organization_id !== e.organizationId) {
      return this.reject(e, ctx, {
        status: 'REJECTED',
        code: 'ERR-DEV-001',
        detail: 'dispositivo não registrado',
      });
    }
    if (device.status !== 'ACTIVE') {
      return this.reject(e, ctx, {
        status: 'REJECTED',
        code: 'ERR-DEV-001',
        detail: `dispositivo ${device.status.toLowerCase()}`,
      });
    }

    // 3. Dedup secundário por (deviceId, deviceSequence).
    const seqOwner = await this.repo.findEventIdBySequence(
      e.deviceId,
      e.deviceSequence,
    );
    if (seqOwner && seqOwner !== e.eventId) {
      return this.reject(e, ctx, {
        status: 'CONFLICT',
        code: 'ORDER_VIOLATION',
        detail: `deviceSequence ${e.deviceSequence} já usado pelo evento ${seqOwner}`,
      });
    }

    // 4. Assinatura do dispositivo (R26). Evento do site é montado pelo próprio
    // servidor, sem chave de aparelho (`serverSigned`). O modo legado mantém a fixture de
    // laboratório, enquanto o modo ecdsa exige uma chave P-256 registrada.
    const signatureMode = process.env.EVENT_SIGNATURE_MODE ?? 'legacy';
    const signatureValid = verifyEventSignature(e, device.public_key);
    if (!ctx.serverSigned && (signatureMode === 'ecdsa' ? !signatureValid : !e.signature || e.signature.length < 4)) {
      return this.reject(e, ctx, {
        status: 'REJECTED',
        code: 'ERR-EVT-SIGNATURE',
        detail: signatureMode === 'ecdsa'
          ? 'assinatura ECDSA inválida para a chave do dispositivo'
          : 'assinatura ausente ou malformada',
      });
    }

    // 5. Integridade do payload: o hash declarado precisa bater com o conteúdo.
    const hash = computeHash(e.payload);
    if (hash !== e.payloadHash) {
      return this.reject(e, ctx, {
        status: 'REJECTED',
        code: 'ERR-EVT-HASH',
        detail: 'payloadHash não corresponde ao payload canônico',
      });
    }

    // 6. Sujeito precisa existir (exceto quando o próprio evento o cria).
    if (!e.animalId && !WITHOUT_ANIMAL.has(e.eventType)) {
      return this.reject(e, ctx, {
        status: 'REJECTED',
        code: 'ERR-EVT-DATA',
        detail: `${e.eventType} exige animalId`,
      });
    }
    if (e.animalId && e.eventType !== EventType.REGISTER_ANIMAL) {
      const exists = await this.repo.animalWritable(
        e.animalId, e.organizationId, ctx.farms && [...ctx.farms, e.propertyId ?? '']) ||
        // O animal vendido que faltou ainda consta na origem; quem o esperava
        // pode dizer que apareceu.
        (e.eventType === EventType.PROPERTY_ENTRY && !!e.propertyId &&
          await this.repo.missingOnArrival(e.animalId, e.propertyId));
      if (!exists) {
        return this.reject(e, ctx, {
          status: 'CONFLICT',
          code: 'SUBJECT_UNKNOWN',
          detail: `animal ${e.animalId} inexistente nesta base`,
        });
      }

      // R14: ciclo encerrado só aceita tipos compatíveis.
      const state = await this.repo.animalState(e.animalId);
      const closed =
        state && CLOSED_STATUS.includes(state.lifecycle_status);
      // Gado entregue a um parceiro pode ser abatido lá ou voltar (leilão sem venda).
      const backFromPartner = state?.lifecycle_status === 'CLOSED' &&
        (e.eventType === EventType.SLAUGHTER || e.eventType === EventType.PROPERTY_ENTRY) &&
        await this.operations.leftToPartner(e.animalId, e.organizationId);
      // O laudo chega dias depois da coleta: o animal já pode ter morrido.
      const lateResult = e.eventType === EventType.EXAM && !!str(e.payload['resultOf']);
      if (closed && !backFromPartner && !lateResult && !ALLOWED_AFTER_CLOSE.has(e.eventType)) {
        return this.reject(e, ctx, {
          status: 'CONFLICT',
          code: 'SUBJECT_CLOSED',
          detail: `animal com ciclo ${state!.lifecycle_status} não aceita ${e.eventType}`,
        });
      }
    }

    // 7. Regras específicas por tipo.
    const ruleFailure = await this.checkTypeRules(e) ?? await this.checkFarmInUse(e, ctx);
    if (ruleFailure) return this.reject(e, ctx, ruleFailure);

    // 8. Persistência transacional + projeções + âncora pendente.
    const timeSuspect =
      new Date(e.occurredAt).getTime() >
      Date.now() + CLOCK_FUTURE_TOLERANCE_MS;

    try {
      await this.repo.withTransaction(async (client) => {
        // A FK de core.event.animal_id exige a identidade antes do evento.
        // Ambos são criados na mesma transação, sem janela de inconsistência.
        if (e.eventType === EventType.REGISTER_ANIMAL) {
          await this.repo.insertAnimal(client, e);
        }
        await this.repo.insertEvent(client, e, {
          clockSkewMs: ctx.clockSkewMs,
          timeSuspect,
        });
        // Registro de campo nunca se perde por causa do plano: entra e fica contado.
        const outside = ctx.plan && await eventBlocked(
          client, ctx.plan, e.organizationId, e.eventType, e.payload, e.subjectId);
        if (outside) await this.repo.markOutsidePlan(client, e, outside);
        await this.applyProjections(client, e);
        await this.repo.saveVerdict(client, e, {
          eventId: e.eventId,
          status: 'ACCEPTED',
        });
      });
    } catch (err) {
      // Corrida entre dois lotes concorrentes com o mesmo evento: o índice
      // único resolve, e a resposta idempotente é a do vencedor.
      const existing = await this.repo.findVerdict(e.eventId);
      if (existing) return { ...stripInternal(existing), duplicate: true };
      if (!(err instanceof CorrectionRace || err instanceof MovementRace) && !dataFailure(err)) {
        this.log.error(`falha ao persistir evento ${e.eventId}`, err as Error);
      }
      throw err;
    }

    return { eventId: e.eventId, status: 'ACCEPTED' };
  }

  private async checkTypeRules(
    e: EventEnvelopeDto,
  ): Promise<Omit<EventVerdict, 'eventId'> | undefined> {
    const roleFailure = await this.checkRoleRule(e) ?? await this.checkFieldRules(e);
    return roleFailure ?? checkOperationRules(e, this.operations);
  }

  private async checkFieldRules(
    e: EventEnvelopeDto,
  ): Promise<Omit<EventVerdict, 'eventId'> | undefined> {

    switch (e.eventType) {
      case EventType.REGISTER_ANIMAL: {
        const animalId = e.animalId ?? e.subjectId;
        if (await this.repo.animalExists(animalId)) {
          return {
            status: 'REJECTED',
            code: 'ERR-ANI-001',
            detail: `animal ${animalId} já existe`,
          };
        }
        const sex = str(e.payload['sex']);
        if (sex !== 'M' && sex !== 'F') {
          return {
            status: 'REJECTED',
            code: 'ERR-ANI-004',
            detail: 'sexo deve ser M ou F',
          };
        }
        if (!str(e.payload['birthType'])) {
          return {
            status: 'REJECTED',
            code: 'ERR-ANI-005',
            detail: 'birthType obrigatório',
          };
        }
        if (e.payload['birthDate'] !== undefined && e.payload['birthDate'] !== null &&
            !plausibleBirth(e.payload['birthDate'])) {
          return {
            status: 'REJECTED',
            code: 'ERR-ANI-003',
            detail: 'data de nascimento inválida ou futura',
          };
        }
        // Quem vendeu é opcional, só na compra, e tem de estar no cadastro desta conta.
        const seller = e.payload['sellerPartnerId'];
        if (seller !== undefined && !(e.payload['birthType'] === 'PURCHASED' &&
            typeof seller === 'string' && UUID.test(seller) &&
            await this.operations.registryActive('partner', seller, e.organizationId))) {
          return {
            status: 'REJECTED',
            code: 'ERR-EVT-DATA',
            detail: 'o vendedor precisa ser um parceiro ativo da sua organização, e só em animal comprado',
          };
        }
        // Mãe de outro cliente ligaria o gado dele a esta ficha.
        const dam = str(e.payload['damId']);
        if (dam && !(UUID.test(dam) && await this.repo.animalInOrganization(dam, e.organizationId, null))) {
          return {
            status: 'REJECTED',
            code: 'ERR-EVT-DATA',
            detail: 'mãe não encontrada na sua organização',
          };
        }
        const official = str(e.payload['officialAnimalId']);
        if (official && !OFFICIAL_NUMBER.test(official)) {
          return { status: 'REJECTED', code: 'ERR-IDF-002', detail: officialHint };
        }
        if (official && (await this.repo.animalHoldingOfficial(official))) {
          return {
            status: 'CONFLICT',
            code: 'IDENTIFIER_TAKEN',
            detail: `número oficial ${official} já pertence a outro animal`,
          };
        }
        // R3: um RFID ativo nunca pertence a dois animais — faltava aqui
        // (só existia em LINK_IDENTIFIER/REIDENTIFICATION). Sem essa
        // checagem, um RFID já em uso batia direto na constraint única do
        // banco e derrubava o lote com 500 cru, sem veredicto pro cliente,
        // travando a fila offline em retry infinito.
        const identifiers = Array.isArray(e.payload['initialIdentifiers'])
          ? (e.payload['initialIdentifiers'] as unknown[])
          : [];
        // Brinco de dupla frequência traz dois chips: confere os dois.
        const chips = identifiers.flatMap((item) => {
          const code = item && typeof item === 'object'
            ? str((item as Record<string, unknown>)['rfidCode']) : undefined;
          return code ? [code] : [];
        });
        for (const rfid of chips) {
          const owner = await this.repo.animalHoldingRfid(rfid);
          if (owner) {
            return {
              status: 'CONFLICT',
              code: 'IDENTIFIER_TAKEN',
              detail: takenHint(rfid, owner, e.organizationId),
            };
          }
        }
        return undefined;
      }

      case EventType.LINK_IDENTIFIER:
      case EventType.REIDENTIFICATION: {
        const next = e.eventType === EventType.REIDENTIFICATION
          ? e.payload['newIdentifier']
          : e.payload;
        const nextRecord = next && typeof next === 'object'
          ? next as Record<string, unknown>
          : e.payload;
        const rfid = str(nextRecord['rfidCode']);
        // R3: um RFID ativo nunca pertence a dois animais — vale para os dois
        // chips do brinco de dupla frequência.
        for (const chip of [rfid, str(nextRecord['secondaryRfidCode'])]) {
          const owner = chip ? await this.repo.animalHoldingRfid(chip) : undefined;
          if (owner && owner.id !== e.animalId) {
            return {
              status: 'CONFLICT',
              code: 'IDENTIFIER_TAKEN',
              detail: takenHint(chip!, owner, e.organizationId),
            };
          }
        }
        if (e.eventType === EventType.LINK_IDENTIFIER && !rfid &&
            !str(nextRecord['secondaryRfidCode']) && !str(nextRecord['visualTagNumber']) &&
            !str(nextRecord['officialNumber'])) {
          return {
            status: 'REJECTED',
            code: 'ERR-IDF-003',
            detail: 'informe o chip, o número do brinco ou o número oficial',
          };
        }
        if (e.eventType === EventType.REIDENTIFICATION &&
            (!str(e.payload['oldIdentifierId']) || !str(e.payload['reason']))) {
          return {
            status: 'REJECTED',
            code: 'ERR-IDF-003',
            detail: 'oldIdentifierId e reason são obrigatórios na troca',
          };
        }
        if (e.eventType === EventType.REIDENTIFICATION && !rfid &&
            !str(nextRecord['visualTagNumber']) && !str(nextRecord['officialNumber'])) {
          return {
            status: 'REJECTED',
            code: 'ERR-IDF-003',
            detail: 'a troca precisa do identificador novo',
          };
        }
        if (e.eventType === EventType.REIDENTIFICATION && e.animalId) {
          const oldId = str(e.payload['oldIdentifierId']);
          if (oldId && !(await this.repo.identifier(oldId, e.animalId))) {
            return {
              status: 'REJECTED',
              code: 'ERR-IDF-004',
              detail: 'identificador anterior não está ativo neste animal',
            };
          }
        }
        return undefined;
      }

      case EventType.VACCINATION:
      case EventType.TREATMENT: {
        const productRef = str(e.payload['productRef']);
        if (!productRef || !(await this.repo.vetProduct(productRef, e.organizationId))?.active) {
          return {
            status: 'REJECTED',
            code: 'ERR-SAN-003',
            detail: 'produto veterinário ausente ou inativo no catálogo',
          };
        }
        return undefined;
      }

      case EventType.PROPERTY_ENTRY:
        // Ninguém põe animal na propriedade alheia: transferência é embarque.
        if ((e.payload['propertyId'] ?? e.propertyId) !== e.propertyId) {
          return {
            status: 'REJECTED',
            code: 'ERR-MOV-005',
            detail: 'a entrada é registrada pela propriedade que recebe',
          };
        }
        // Serve ao animal que faltou numa chegada (R16). Com a viagem aberta,
        // quem encerra é o recebimento do embarque.
        if (await this.repo.inOpenShipment(e.animalId!)) {
          return {
            status: 'CONFLICT',
            code: 'ERR-MOV-001',
            detail: 'animal em trânsito: registre a chegada do embarque',
          };
        }
        return undefined;

      case EventType.PADDOCK_CHANGE: {
        const paddockId = str(e.payload['paddockId']);
        const paddock = paddockId ? await this.repo.paddock(paddockId) : undefined;
        if (!paddock || (e.propertyId && paddock.property_id !== e.propertyId)) {
          return {
            status: 'REJECTED',
            code: 'ERR-AREA-001',
            detail: 'piquete inexistente ou fora da propriedade do evento',
          };
        }
        return undefined;
      }

      case EventType.SHIPMENT_DISPATCHED: {
        const purpose = str(e.payload['purpose']);
        if (!purpose || !SHIPMENT_PURPOSES.includes(purpose)) {
          return {
            status: 'REJECTED',
            code: 'ERR-EVT-DATA',
            detail: 'finalidade do embarque ausente ou desconhecida',
          };
        }
        const animalIds = Array.isArray(e.payload['animalIds'])
          ? e.payload['animalIds'].filter((id): id is string => typeof id === 'string')
          : [];
        if (animalIds.length === 0) {
          return {
            status: 'REJECTED',
            code: 'ERR-MOV-002',
            detail: 'embarque precisa de ao menos um animal',
          };
        }
        const dispatchFailure = await checkDispatch(e, this.operations);
        if (dispatchFailure) return dispatchFailure;
        const shipmentId = str(e.payload['shipmentId']) ?? e.subjectId;
        const folder = await this.repo.shipmentState(shipmentId);
        // A pasta em preparo sai pelo próprio número, e só da fazenda que a montou.
        if (folder && (folder.status !== 'DRAFT' || folder.origin_property_id !== e.propertyId)) {
          return {
            status: 'CONFLICT',
            code: 'ERR-MOV-006',
            detail: `embarque ${shipmentId} já foi registrado`,
          };
        }
        for (const animalId of animalIds) {
          const state = await this.repo.animalState(animalId);
          // Só embarca quem está na propriedade de quem expede: sem isto uma
          // organização levaria o gado de outra.
          if (!state || state.current_property_id !== e.propertyId) {
            return {
              status: 'CONFLICT',
              code: 'SUBJECT_UNKNOWN',
              detail: `animal ${animalId} não está nesta propriedade`,
            };
          }
          if (CLOSED_STATUS.includes(state.lifecycle_status)) {
            return {
              status: 'CONFLICT',
              code: 'SUBJECT_CLOSED',
              detail: `animal ${animalId} com ciclo ${state.lifecycle_status} não embarca`,
            };
          }
          if (state.lifecycle_status === 'IN_TRANSIT') {
            return {
              status: 'CONFLICT',
              code: 'ERR-MOV-001',
              detail: `animal ${animalId} já está em trânsito`,
            };
          }
          if (purpose === 'ABATE' &&
              (state.quarantined || (state.withdrawal_until &&
                  state.withdrawal_until > new Date(e.occurredAt)))) {
            return {
              status: 'CONFLICT',
              code: 'ERR-MOV-001',
              detail: `animal ${animalId} tem bloqueio sanitário para abate`,
            };
          }
        }
        return folder && checkFolder(e, shipmentId, animalIds, this.operations, await this.settings.get(e.organizationId));
      }

      case EventType.SHIPMENT_RECEIVED: {
        const shipmentId = str(e.payload['shipmentId']) ?? e.subjectId;
        const shipment = await this.repo.shipmentState(shipmentId);
        // O que não saiu é plano da origem: para o destino, não existe.
        if (!shipment || (!shipment.departed && shipment.origin_property_id !== e.propertyId)) {
          return {
            status: 'CONFLICT',
            code: 'SUBJECT_UNKNOWN',
            detail: `embarque ${shipmentId} inexistente`,
          };
        }
        // Doc 5 §4.6: quem confere é o destino; a origem não encerra a própria carga.
        // Parceiro de fora do sistema não tem quem confira: a origem anota a
        // entrega, senão o gado ficaria em viagem para sempre.
        const delivered = !!shipment.destination_partner_id &&
          shipment.origin_property_id === e.propertyId;
        if (!delivered && shipment.destination_property_id !== e.propertyId) {
          return {
            status: 'REJECTED',
            code: 'ERR-MOV-005',
            detail: 'só a propriedade de destino recebe este embarque',
          };
        }
        if (shipment.status !== 'DISPATCHED') {
          return {
            status: 'CONFLICT',
            code: 'ERR-MOV-003',
            detail: shipment.status === 'DRAFT' ? 'o embarque ainda não saiu'
              : `embarque está ${shipment.status.toLowerCase()} e não pode ser recebido`,
          };
        }
        const readAnimalIds = Array.isArray(e.payload['readAnimalIds'])
          ? e.payload['readAnimalIds'].filter((id): id is string => typeof id === 'string')
          : [];
        if (delivered && readAnimalIds.some((id) => !shipment.animal_ids.includes(id))) {
          return {
            status: 'REJECTED',
            code: 'ERR-EVT-DATA',
            detail: 'a entrega só confere animais deste embarque',
          };
        }
        for (const animalId of readAnimalIds) {
          if (!(await this.repo.animalExists(animalId))) {
            return {
              status: 'CONFLICT',
              code: 'SUBJECT_UNKNOWN',
              detail: `animal ${animalId} inexistente nesta base`,
            };
          }
        }
        return undefined;
      }

      case EventType.GTA_REGISTERED: {
        const shipmentId = str(e.payload['shipmentId']) ?? e.subjectId;
        const shipment = await this.repo.shipmentState(shipmentId);
        if (!shipment || shipment.origin_property_id !== e.propertyId) {
          return {
            status: 'CONFLICT',
            code: 'SUBJECT_UNKNOWN',
            detail: `embarque ${shipmentId} não saiu desta propriedade`,
          };
        }
        const number = str(e.payload['gtaNumber']);
        const uf = str(e.payload['gtaUf']);
        if (!number || !uf || !/^[A-Z]{2}$/.test(uf)) {
          return {
            status: 'REJECTED',
            code: 'ERR-MOV-004',
            detail: 'GTA exige número e UF com duas letras',
          };
        }
        return undefined;
      }

      case EventType.WEIGHING: {
        const weight = num(e.payload['weightKg']);
        if (weight === undefined) {
          return {
            status: 'REJECTED',
            code: 'ERR-PES-001',
            detail: 'weightKg ausente',
          };
        }
        if (weight < WEIGHT_MIN_KG || weight > WEIGHT_MAX_KG) {
          return {
            status: 'REJECTED',
            code: 'ERR-PES-001',
            detail: `peso ${weight} kg fora da faixa plausível (${WEIGHT_MIN_KG}–${WEIGHT_MAX_KG})`,
          };
        }
        if (e.animalId) {
          const state = await this.repo.animalState(e.animalId);
          if (state?.lifecycle_status === 'IN_TRANSIT') {
            return {
              status: 'CONFLICT',
              code: 'ERR-MOV-001',
              detail: 'animal em trânsito não pode ser pesado nesta propriedade',
            };
          }
        }
        return undefined;
      }

      case EventType.CORRECTED:
        return this.checkCorrection(e);

      case EventType.DEATH:
        if (!DEATH_CAUSES.has(str(e.payload['causeCategory']) ?? '')) {
          return {
            status: 'REJECTED',
            code: 'ERR-ANI-006',
            detail: 'causeCategory ausente ou fora do catálogo',
          };
        }
        return undefined;

      default:
        return undefined;
    }
  }

  /**
   * CORRECTED (Doc 5 §4.10): o original fica, marcado como corrigido. A cadeia
   * é linear — corrige-se a correção, nunca o mesmo evento duas vezes.
   */
  private async checkCorrection(
    e: EventEnvelopeDto,
  ): Promise<Omit<EventVerdict, 'eventId'> | undefined> {
    const targetId = str(e.payload['targetEventId']);
    const target = targetId && targetId === e.correctionOf
      ? await this.repo.correctionTarget(targetId, e.organizationId)
      : undefined;
    if (!target || target.animalId !== (e.animalId ?? null)) {
      return {
        status: 'REJECTED',
        code: 'ERR-COR-001',
        detail: 'evento a corrigir não encontrado nesta organização',
      };
    }
    if (target.corrected) {
      return {
        status: 'CONFLICT',
        code: 'ERR-COR-002',
        detail: 'evento já corrigido; corrija a correção mais recente',
      };
    }
    if (!target.isWeighing) {
      return {
        status: 'REJECTED',
        code: 'ERR-COR-003',
        detail: 'por enquanto só pesagem aceita correção',
      };
    }
    if (!str(e.payload['reason'])) {
      return {
        status: 'REJECTED',
        code: 'ERR-COR-004',
        detail: 'motivo da correção é obrigatório',
      };
    }
    const weight = correctedWeight(e);
    if (weight === undefined || weight < WEIGHT_MIN_KG || weight > WEIGHT_MAX_KG) {
      return {
        status: 'REJECTED',
        code: 'ERR-PES-001',
        detail: `peso corrigido ausente ou fora da faixa plausível (${WEIGHT_MIN_KG}–${WEIGHT_MAX_KG})`,
      };
    }
    // Doc 7 §3: quem corrige é o autor ou um papel acima.
    if (target.actorId !== e.actorId && !(await this.repo.actorHasRole(
      e.actorId, e.organizationId, ['PROD', 'TECN'], e.occurredAt, EVENT_AREA[e.eventType],
    ))) {
      return {
        status: 'REJECTED',
        code: 'ERR-COR-005',
        detail: 'só o autor, o produtor ou o técnico corrigem esta pesagem',
      };
    }
    return undefined;
  }

  private async checkRoleRule(
    e: EventEnvelopeDto,
  ): Promise<Omit<EventVerdict, 'eventId'> | undefined> {
    const privateHealth = new Set<EventType>([
      EventType.DIAGNOSIS,
      EventType.TREATMENT,
      EventType.QUARANTINE,
      EventType.RELEASE,
    ]);
    // Óbito encerra o ciclo do animal: só produtor ou veterinário (Doc 5 §3).
    if (e.eventType === EventType.DEATH) {
      const allowed = await this.repo.actorHasRole(
        e.actorId, e.organizationId, ['PROD', 'VETE'], e.occurredAt, EVENT_AREA[e.eventType],
      );
      return allowed ? undefined : {
        status: 'REJECTED',
        code: 'ERR-ANI-007',
        detail: 'DEATH exige papel PROD ou VETE vigente',
      };
    }
    if (!privateHealth.has(e.eventType)) {
      const roles = EVENT_ROLES[e.eventType] ?? [];
      const area = EVENT_AREA[e.eventType];
      // Vale o papel no dia do fato ou agora: relógio atrasado do celular não
      // pode recusar o registro de quem acabou de ser cadastrado.
      const allowed = roles.length > 0 && (
        await this.repo.actorHasRole(e.actorId, e.organizationId, roles, e.occurredAt, area) ||
        await this.repo.actorHasRole(
          e.actorId, e.organizationId, roles, new Date().toISOString(), area,
        ));
      return allowed ? undefined : {
        status: 'REJECTED',
        code: 'ERR-AUTH-403',
        detail: `seu papel não registra ${e.eventType}`,
      };
    }
    const allowed = await this.repo.actorHasRole(
      e.actorId,
      e.organizationId,
      ['VETE'],
      e.occurredAt,
      EVENT_AREA[e.eventType],
    );
    if (allowed) return undefined;
    return {
      status: 'REJECTED',
      code: 'ERR-SAN-001',
      detail: `${e.eventType} exige papel VETE vigente`,
    };
  }

  private async applyProjections(
    client: Parameters<
      Parameters<EventsRepository['withTransaction']>[0]
    >[0],
    e: EventEnvelopeDto,
  ): Promise<void> {
    await this.applyFieldProjections(client, e);
    await this.operations.apply(client, e);
  }

  private async applyFieldProjections(
    client: Parameters<
      Parameters<EventsRepository['withTransaction']>[0]
    >[0],
    e: EventEnvelopeDto,
  ): Promise<void> {
    switch (e.eventType) {
      case EventType.REGISTER_ANIMAL:
        break;

      case EventType.WEIGHING:
        await this.repo.applyWeighing(
          client,
          e,
          num(e.payload['weightKg'])!,
          str(e.payload['weightSource']) ?? 'MANUAL',
        );
        break;

      case EventType.VACCINATION:
      case EventType.EXAM:
      case EventType.DIAGNOSIS:
      case EventType.TREATMENT:
      case EventType.WITHDRAWAL_PERIOD:
        await this.repo.applyHealthEvent(
          client,
          e,
          str(e.payload['productRef']) ?? null,
          valueAsText(e.payload['dosage']) ?? null,
          str(e.payload['withdrawalUntil']) ?? null,
          // Agrupador de aplicação em lote (Doc 5 §4.4): liga os eventos
          // gerados numa mesma passagem de manejo.
          str(e.payload['batchId']) ?? null,
        );
        break;

      case EventType.LINK_IDENTIFIER:
        await this.repo.applyIdentifierLink(
          client,
          e,
          str(e.payload['rfidCode']) ?? null,
          str(e.payload['visualTagNumber']) ?? null,
          str(e.payload['secondaryRfidCode']) ?? null,
        );
        break;

      case EventType.REIDENTIFICATION:
        await this.repo.applyReidentification(client, e, e.payload);
        break;

      case EventType.LOT_CHANGE:
        await this.repo.applyLotChange(
          client,
          e,
          str(e.payload['toLot']) ?? str(e.payload['lot']) ?? 'Sem lote',
        );
        break;

      case EventType.PADDOCK_CHANGE:
        await this.repo.applyPaddockChange(client, e, str(e.payload['paddockId'])!);
        break;

      case EventType.OFFSPRING_LINK:
        await this.repo.applyOffspringLink(client, e, str(e.payload['damId'])!);
        break;

      case EventType.QUARANTINE:
        await this.repo.applyQuarantine(client, e, true);
        break;

      case EventType.RELEASE:
        await this.repo.applyQuarantine(client, e, false);
        break;

      case EventType.PROPERTY_EXIT:
        await this.repo.applyPropertyExit(client, e);
        break;

      case EventType.PROPERTY_ENTRY:
        await this.repo.applyPropertyEntry(
          client,
          e,
          str(e.payload['propertyId']) ?? e.propertyId!,
        );
        break;

      case EventType.SHIPMENT_DISPATCHED:
        await this.repo.applyShipmentDispatched(client, e);
        break;

      case EventType.SHIPMENT_RECEIVED:
        await this.repo.applyShipmentReceived(client, e);
        break;

      case EventType.GTA_REGISTERED:
        await this.repo.applyGtaRegistered(
          client,
          e,
          str(e.payload['gtaNumber'])!,
          str(e.payload['gtaUf']) ?? null,
        );
        break;

      case EventType.SLAUGHTER:
        await this.repo.applyLifecycle(client, e, 'SLAUGHTERED');
        break;

      case EventType.DEATH:
        await this.repo.applyLifecycle(client, e, 'DEAD');
        break;

      case EventType.CORRECTED:
        await this.repo.applyWeighingCorrection(client, e, correctedWeight(e)!);
        break;

      default:
        break;
    }
  }

  /**
   * Fazenda desativada não recebe registro novo. Passa o que termina ou
   * documenta o que já aconteceu (inclusive o abate, informado depois, de gado
   * já entregue) e o que o celular anotou antes da desativação.
   */
  private async checkFarmInUse(
    e: EventEnvelopeDto, ctx: IngestContext,
  ): Promise<Omit<EventVerdict, 'eventId'> | undefined> {
    if (!e.propertyId || e.eventType === EventType.DOCUMENT_ATTACHED || e.eventType === EventType.SLAUGHTER ||
        !(await this.repo.farmClosed(e.propertyId, ctx.serverSigned ? null : e.occurredAt)) ||
        await this.repo.finishes(e)) return undefined;
    return {
      status: 'CONFLICT',
      code: 'PROPERTY_INACTIVE',
      detail: 'esta fazenda está desativada',
    };
  }

  private async reject(
    e: EventEnvelopeDto,
    ctx: { syncJobId?: string },
    v: Omit<EventVerdict, 'eventId'>,
  ): Promise<EventVerdict> {
    const stored = await this.repo.withTransaction(async (client) => {
      let conflictId: string | undefined;
      if (v.status === 'CONFLICT') {
        conflictId = await this.repo.insertConflict(
          client,
          e,
          v.code ?? 'UNKNOWN',
          {
            detail: v.detail,
            eventType: e.eventType,
            animalId: e.animalId,
            actorId: e.actorId,
            propertyId: e.propertyId,
            occurredAt: e.occurredAt,
            payload: e.payload,
          },
          ctx.syncJobId,
        );
      }
      const full: StoredVerdict = { eventId: e.eventId, ...v, conflictId };
      await this.repo.saveVerdict(client, e, full);
      return full;
    });
    return stripInternal(stored);
  }

  /** Leitura por animal só dentro da própria organização (Doc 7 — ABAC). */
  /** Fazendas em que o registro desta pessoa pode ter sido feito. */
  recordingProperties(user: AuthPrincipal): Promise<RecordingFarm[]> {
    return this.repo.recordingProperties(user);
  }

  async timeline(animalId: string, user: AuthPrincipal) {
    const past = await this.assertVisible(animalId, user);
    const rows = await this.repo.timeline(animalId, user.organizationId, past);
    // A ficha é do rebanho; a vacina nela só aparece para quem vê a sanidade.
    const hidden = hiddenFor(user);
    return hidden.length ? rows.filter((row) => !hidden.includes((row as { eventType: string }).eventType)) : rows;
  }

  async identifiers(animalId: string, user: AuthPrincipal) {
    const past = await this.assertVisible(animalId, user);
    return this.repo.identifiers(animalId, user.organizationId, past);
  }

  async relations(animalId: string, user: AuthPrincipal) {
    const past = await this.assertVisible(animalId, user);
    return this.repo.relations(animalId, user.organizationId, past);
  }

  async weights(animalId: string, user: AuthPrincipal) {
    const past = await this.assertVisible(animalId, user);
    return this.repo.weights(animalId, user.organizationId, past);
  }

  /**
   * Animal da organização e, para quem tem fazendas marcadas, de uma delas.
   * Responde `true` quando o animal já é de outro cliente: quem vendeu segue
   * vendo o que registrou, nunca o que o dono novo registra.
   */
  private async assertVisible(animalId: string, user: AuthPrincipal): Promise<boolean> {
    if (!FARM_STAFF.some((role) => user.roles.includes(role)) || !UUID.test(animalId) ||
        !(await this.repo.animalInOrganization(
          animalId, user.organizationId, user.propertyIds))) {
      throw new NotFoundException('animal não encontrado');
    }
    return !(await this.repo.animalWritable(animalId, user.organizationId, undefined));
  }

  animals(propertyId: string) {
    return this.repo.animalsByProperty(propertyId);
  }

  conflicts(user: AuthPrincipal, status: 'open' | 'resolved' | 'all' = 'open') {
    return this.repo.conflicts(user, status);
  }

  async conflict(user: AuthPrincipal, id: string) {
    const [row] = await this.repo.conflicts(user, 'all', id);
    if (!row) throw new NotFoundException('pendência não encontrada');
    return { ...row, system: await this.repo.conflictSystem(user, row.detail as Record<string, unknown>) };
  }
}

/** Dia válido, com hora ou sem, de um boi que ainda pode estar vivo ou no papel. */
function plausibleBirth(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) return false;
  const day = value.slice(0, 10);
  const at = Date.parse(value);
  const real = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at) && !Number.isNaN(real.getTime()) &&
    real.toISOString().slice(0, 10) === day && day >= '1970-01-01' && at <= Date.now();
}

/** O id do outro animal só aparece para quem é dono dele. */
function takenHint(chip: string, owner: { id: string; organizationId: string | null }, organizationId: string) {
  return owner.organizationId === organizationId
    ? `RFID ${chip} já ativo no animal ${owner.id}`
    : `RFID ${chip} já está ativo em outro animal`;
}

/** Recusas permanentes do Postgres: dado inválido (22) ou restrição (23). */
function dataFailure(error: unknown): Omit<EventVerdict, 'eventId'> | undefined {
  const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
  // Dois aparelhos desmamando o mesmo bezerro ao mesmo tempo.
  if (code === '23505' && constraint === 'weaning_animal_uk') {
    return { status: 'CONFLICT', code: 'ERR-MAN-002', detail: WEANED_ALREADY };
  }
  if (code === '23505' && /identifier|official/.test(constraint ?? '')) {
    return {
      status: 'CONFLICT',
      code: 'IDENTIFIER_TAKEN',
      detail: 'o animal já tem este tipo de identificador ou o número já está em uso',
    };
  }
  return typeof code === 'string' && /^2[23]/.test(code)
    ? { status: 'REJECTED', code: 'ERR-EVT-DATA', detail: 'dado inválido no registro' }
    : undefined;
}

function stripInternal(v: StoredVerdict): EventVerdict {
  const { conflictId, ...rest } = v;
  return conflictId ? { ...rest, conflictId } : rest;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function correctedWeight(e: EventEnvelopeDto): number | undefined {
  const fields = e.payload['correctedFields'];
  return fields && typeof fields === 'object'
    ? num((fields as Record<string, unknown>)['weightKg'])
    : undefined;
}

function valueAsText(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (v === undefined || v === null) return undefined;
  return JSON.stringify(v);
}

/** Mensagem assinada pelo dispositivo (Doc 8 §9 / R26). */
export function eventSigningInput(e: Pick<
  EventEnvelopeDto,
  'eventId' | 'eventType' | 'subjectId' | 'occurredAt' | 'deviceSequence' | 'payloadHash'
>): string {
  return [
    e.eventId,
    e.eventType,
    e.subjectId,
    e.occurredAt,
    e.deviceSequence,
    e.payloadHash,
  ].join('|');
}

export function verifyEventSignature(
  e: EventEnvelopeDto,
  publicKey: string | null,
): boolean {
  if (!publicKey || !e.signature || e.signature.length < 4) return false;
  try {
    const key = publicKey.trim().startsWith('{')
      ? createPublicKey({
          key: JSON.parse(publicKey),
          format: 'jwk',
        })
      : createPublicKey(publicKey);
    return verifySignature(
      'sha256',
      Buffer.from(eventSigningInput(e), 'utf8'),
      { key, dsaEncoding: 'der' },
      Buffer.from(e.signature, 'base64url'),
    );
  } catch {
    return false;
  }
}
