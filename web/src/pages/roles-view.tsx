/** O que as abas de Papéis e acessos usam em comum: figuras, contas e o quadro "anota, só olha, não vê". */
import {
  BadgeCheck, Building2, ClipboardCheck, Drumstick, Eye, EyeOff, FileBarChart, FileText, KeyRound, Lock, Megaphone, PencilLine,
  SearchCheck, Users, type LucideIcon,
} from 'lucide-react';

import { PAGES } from '../app';
import { AREAS, seesPage, type Area, type Grant } from '../lib/areas';
import { accessOf, grantsOf, roleText, type Access, type Reach } from '../lib/roles';
import type { Role } from '../lib/types';
import { Barn, Calf, Cow, Needle, Trough, Truck } from '../ui/field-icons';
import { seesAllFarms, type Member } from './people';

export const AREA_ICONS: Record<Area, LucideIcon> = {
  HERD: Cow, HEALTH: Needle, REPRODUCTION: Calf, TROUGH: Trough, SHIPMENTS: Truck, SLAUGHTER: Drumstick,
  NOTICES: Megaphone, DOCUMENTS: FileText, REGISTRY: Barn, REPORTS: FileBarChart, PEOPLE: Users, ORGANIZATION: Building2,
};

const ROLE_ICONS: Record<string, LucideIcon> = {
  OPER: Cow, PROD: Barn, TECN: ClipboardCheck, VETE: Needle, CERT: BadgeCheck, TRAN: Truck, FRIG: Drumstick, AUDI: SearchCheck, ADMO: Users,
};
export const roleIcon = (role: Role): LucideIcon => (role.code && ROLE_ICONS[role.code]) || KeyRound;

/** Tudo o que se sabe da fazenda para responder quem faz o quê. */
export type Crew = {
  /** Prontos e da fazenda, como a API manda. */
  roles: Role[];
  /** Os prontos que a fazenda dá a alguém. */
  ready: Role[];
  people: Member[];
  offPlan: Area[];
  menu: (grants: Grant[], someFarms?: boolean) => typeof PAGES;
  access: (grants: Grant[], someFarms?: boolean) => Access;
  /** Trabalha só nas fazendas marcadas. */
  limited: (person: Member) => boolean;
  /** Quem tem este papel: quem entra e quem está suspenso. */
  holders: (role: Role) => { active: Member[]; suspended: Member[] };
};

export const grantsOfPerson = (person: Member, roles: Role[]) =>
  grantsOf([...person.readyRoles, ...person.customRoleIds], roles);

export function crewOf(roles: Role[], people: Member[], offPlan: Area[]): Crew {
  const menu: Crew['menu'] = (grants, someFarms) => PAGES
    // Quem tem fazendas marcadas não vê o histórico da conta inteira.
    .filter((page) => seesPage(grants, page) && !(page.path === '/auditoria' && someFarms));
  return {
    roles,
    ready: roles.filter((role) => role.code && role.code !== 'PUBL' && role.code !== 'ADMP'),
    people,
    offPlan,
    menu,
    limited: (person) => person.propertyIds.length > 0 && !seesAllFarms(person.readyRoles, person.customRoleIds, roles),
    access: (grants, someFarms) => {
      const shown = new Set(menu(grants).flatMap((page) => [page.area].flat()));
      // Arquivo aparece dentro da ficha do animal e da pasta do embarque.
      if (shown.has('HERD') || shown.has('SHIPMENTS')) shown.add('DOCUMENTS');
      return accessOf(grants, roles.filter((role) => !role.custom), shown, offPlan, someFarms);
    },
    holders: (role) => {
      const mine = people.filter((person) => (role.id ? person.customRoleIds.includes(role.id) : person.readyRoles.includes(role.code!)));
      return {
        active: mine.filter((person) => person.status === 'ACTIVE'),
        suspended: mine.filter((person) => person.status !== 'ACTIVE'),
      };
    },
  };
}

/** A frase de trabalho do papel; o da fazenda sem descrição diz de onde saiu. */
export function roleSentence(role: Role, crew: Crew): string {
  if (role.code) return roleText(role.code) ?? role.description ?? '';
  if (role.description) return role.description;
  const base = crew.ready.filter((item) => role.baseRoles.includes(item.code!)).map((item) => item.name);
  return `Parecido com ${base.join(' e ')}, com menos coisas.`;
}

const GROUPS: { reach: Reach; title: string; icon: LucideIcon; none: string }[] = [
  { reach: 'WRITE', title: 'Anota e muda', icon: PencilLine, none: 'Não anota nem muda nada.' },
  { reach: 'READ', title: 'Só olha', icon: Eye, none: 'Nada fica só para olhar.' },
  { reach: 'NONE', title: 'Não vê', icon: EyeOff, none: 'Nada fica escondido.' },
  { reach: 'OFF', title: 'Não incluído no plano', icon: Lock, none: '' },
];

/** O acesso em três montes, com figura e palavra. */
export function AccessView({ access }: { access: Access }) {
  return (
    <div className="access">
      {GROUPS.map(({ reach, title, icon: Icon, none }) => {
        const parts = AREAS.filter(({ key }) => access[key].reach === reach);
        if (reach === 'OFF' && parts.length === 0) return null;
        return (
          <section key={reach} className={`access-group ${reach.toLowerCase()}`}>
            <h3><Icon size={18} aria-hidden />{title}</h3>
            {parts.length === 0 ? <p className="access-none">{none}</p> : reach === 'WRITE' ? (
              <ul className="access-does">
                {parts.map((area) => {
                  const Figure = AREA_ICONS[area.key];
                  return (
                    <li key={area.key}>
                      <Figure size={24} aria-hidden />
                      <div>
                        <strong>{area.label}</strong>
                        <span>{access[area.key].deeds.map((deed) => `${deed.text}${deed.onPhone ? ' (só no celular)' : ''}`).join(' · ')}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className="access-chips">
                {parts.map((area) => {
                  const Figure = AREA_ICONS[area.key];
                  return <li key={area.key}><Figure size={18} aria-hidden />{area.label}</li>;
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** As telas que aparecem no menu do site: é o "ver como" mais fiel. */
export function MenuLine({ crew, grants, someFarms }: { crew: Crew; grants: Grant[]; someFarms?: boolean }) {
  const pages = crew.menu(grants, someFarms);
  if (!pages.length) return null;
  return (
    <details className="access-menu">
      <summary>Telas que aparecem no menu do site ({pages.length})</summary>
      <ul className="access-chips">
        {pages.map((page) => <li key={page.path}><page.icon size={17} aria-hidden />{page.short ?? page.label}</li>)}
      </ul>
    </details>
  );
}
