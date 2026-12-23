/** Quem pode saber que algo mudou. Sem conteúdo: quem mostra é a rota de sempre. */
import { Area, EVENT_AREA, rolesIn } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, onlyDrives } from '../auth/require-role';
import { areaHidden, planHides } from '../plans/plan';

/** Como sai do banco (`core.live`, migração 029). */
export type Change = {
  t: string;
  /** Organização. */
  o: string;
  /** Fazendas; ausente = a conta inteira. */
  p?: string[];
  /** Id do que mudou. */
  i?: string;
  /** Pessoas a quem diz respeito: motoristas da viagem, dono do "visto". */
  u?: string[];
  /** Tipo do registro ou área, nos avisos. */
  k?: string;
};

const TASK_ROLES = ['OPER', 'PROD', 'TECN', 'VETE', 'AUDI', 'ADMO', 'ADMP'];
const DEVICE_ROLES = ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'];

const areaOf = (kind: string | undefined): Area | 'FREE' =>
  !kind || kind === 'FREE' ? 'FREE' : (EVENT_AREA as Record<string, Area>)[kind] ?? (kind as Area);

export function canKnow(user: AuthPrincipal, change: Change): boolean {
  if (change.o !== user.organizationId) return false;
  // O plano mudou: toda a conta refaz a sessão.
  if (change.t === 'plano') return true;
  // Pedido de ajuda esperando: só de quem cuida da plataforma.
  if (change.t === 'ajuda') return !user.support && !!user.permissions?.includes('platform.manage');
  if ((change.t === 'viagem' || change.t === 'posicao') && planHides(user.plan, 'SHIPMENTS')) return false;
  const mine = !!change.u?.includes(user.actorId);
  if (change.t === 'meu') return mine;
  const reads = (area: Area | 'FREE', allowed: string[]) =>
    !(area !== 'FREE' && areaHidden(user.plan, area)) && rolesIn(user.grants, area, 'READ').some((role) => allowed.includes(role));
  const drives = onlyDrives({ roles: rolesIn(user.grants, 'SHIPMENTS', 'READ') });
  // Quem só dirige sabe das próprias viagens, e de mais nada.
  if (onlyDrives(user) || (drives && (change.t === 'viagem' || change.t === 'posicao'))) {
    return (change.t === 'viagem' || change.t === 'posicao') && mine;
  }
  if (change.p && user.propertyIds && !change.p.some((farm) => user.propertyIds!.includes(farm))) return false;
  switch (change.t) {
    case 'viagem':
    case 'posicao':
      return reads('SHIPMENTS', FARM_STAFF);
    case 'avisos':
      return reads('NOTICES', FARM_STAFF);
    case 'tarefas':
      return reads('NOTICES', TASK_ROLES);
    case 'pendencias':
      return reads('NOTICES', FARM_STAFF.filter((role) => role !== 'CERT'));
    case 'aparelhos':
      return reads('PEOPLE', DEVICE_ROLES);
    case 'alertas':
      return reads(areaOf(change.k), [...FARM_STAFF, 'TRAN']);
    default:
      return false;
  }
}
