import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../../core/services.dart';
import '../../core/ui_profile/shell_tabs.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/ui_profile/ui_action.dart';
import '../../core/ui_profile/ui_preferences.dart';
import '../../core/ui_profile/ui_profile.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/widgets/ta_icons.dart';
import '../alerts/alerts_screen.dart';
import '../areas/areas_screen.dart';
import '../areas/move_screen.dart';
import '../birth/birth_screen.dart';
import '../death/death_screen.dart';
import '../read/read_screen.dart';
import '../shipment/shipment_screen.dart';
import '../shortcuts/shortcut_actions.dart';
import '../shortcuts/shortcuts_screen.dart';
import '../trough/trough_screen.dart';
import '../vaccination/vaccination_screen.dart';
import '../weighing/weighing_screen.dart';

// Papéis por coluna do Doc 7 §3. Cada ação exige permissão do catálogo da API
// E um destes papéis (D5, Doc 20 §8): vale o mais restritivo.
const _fieldCreators = {'OPER', 'PROD', 'TECN'};
// Fora o motorista: rebanho e avisos são recusados para quem só dirige.
const _everyoneButPublic = {
  'OPER',
  'PROD',
  'TECN',
  'VETE',
  'CERT',
  'FRIG',
  'AUDI',
  'ADMO',
  'ADMP',
};

// Montar embarque e GTA ficam no site; aqui se acompanha e se recebe.
const _shipmentsAccess = UiAccess(
  permissions: {'field.operate'},
  roles: _fieldCreators,
  legacyRoles: _fieldCreators,
  area: 'SHIPMENTS',
  // Com embarque aberto o servidor manda "só consulta", e o bloco fica.
  needs: 'SHIPMENTS',
);

/// Motorista: a viagem dele é o Início, e avisar é o que ele faz. Só vale
/// para quem tem apenas o papel de motorista (`AuthSession.onlyDrives`); quem
/// também trabalha na fazenda avisa por Embarques.
const driverTripAction = UiAction(
  id: 'trip',
  label: 'Avisar da viagem',
  short: 'Viagem',
  icon: TaIcons.truck,
  access: UiAccess(
    permissions: {'shipment.transport'},
    roles: {'TRAN'},
    legacyRoles: {'TRAN'},
  ),
  tab: ShellTab.home,
);

/// Entrada única dos serviços que não têm bloco próprio no Início.
const shortcutsActionId = 'shortcuts';
const _shortcutRoles = {'OPER', 'PROD', 'TECN', 'VETE'};

const _management = UiProfile.management;
const _field = UiProfile.field;
const _operator = UiProfile.operator;
const _technical = UiProfile.technical;

/// Cadastrar o animal de um brinco desconhecido grava; ler, não.
const registerTagAccess = UiAccess(
  permissions: {'field.operate'},
  roles: _fieldCreators,
  legacyRoles: _fieldCreators,
);

/// Ler brinco — também usado pelo botão central do shell.
final readAction = UiAction(
  id: 'read',
  label: 'Ler brinco',
  icon: TaIcons.tag,
  access: const UiAccess(
    // Quem atende o animal também o acha pelo brinco; ler não grava nada.
    permissions: {'field.operate', 'health.apply'},
    roles: {..._fieldCreators, 'VETE'},
    legacyRoles: {..._fieldCreators, 'VETE'},
  ),
  screen: (_, _) => const ReadScreen(),
  homeOrder: const {_management: 2, _field: 0, _operator: 0, _technical: 3},
  primaryIn: const {_field, _operator},
);

/// Todas as ações que podem aparecer no Início. A ordem de cada perfil segue a
/// matriz do Doc 20 §7; a autorização vem da sessão, nunca do perfil.
final homeActionCatalog = <UiAction>[
  readAction,
  UiAction(
    id: 'weighing',
    label: 'Pesagem',
    short: 'Pesar',
    labels: const {_operator: 'Pesar'},
    icon: TaIcons.scale,
    // Doc 7: Pesagens "C" só para OPER e TECN. PROD tem field.operate no
    // catálogo, mas não cria pesagem até a divergência ser decidida (D5/I1).
    access: const UiAccess(
      permissions: {'field.operate'},
      roles: {'OPER', 'TECN'},
      legacyRoles: {'OPER', 'TECN'},
    ),
    screen: (_, _) => const WeighingScreen(),
    homeOrder: const {_management: 3, _field: 1, _operator: 1, _technical: 6},
    primaryIn: const {_field, _operator},
  ),
  const UiAction(
    id: 'animals',
    label: 'Animais',
    short: 'Ver animais',
    labels: {_operator: 'Ver animal'},
    icon: TaIcons.cow,
    // D2: não há permissão de leitura no catálogo; consulta é de todo papel
    // com vínculo, exceto a visão pública.
    access: UiAccess(roles: _everyoneButPublic),
    tab: ShellTab.animals,
    homeOrder: {_management: 0, _field: 2, _operator: 2, _technical: 2},
    primaryIn: {_management},
  ),
  UiAction(
    id: 'alerts',
    label: 'Alertas',
    short: 'Avisos',
    icon: Icons.notifications_active_outlined,
    access: const UiAccess(roles: _everyoneButPublic),
    screen: (context, _) {
      final tabs = ShellTabs.maybeOf(context);
      return AlertsScreen(
        onOpenPending: tabs == null
            ? null
            : () => tabs.select(ShellTab.pending),
        canOpenShipments: _shipmentsAccess.allows(Services.of(context).auth),
      );
    },
    homeOrder: const {_management: 1, _field: 7, _technical: 1},
    primaryIn: const {_management, _technical},
  ),
  UiAction(
    id: 'vaccination',
    label: 'Vacinação',
    short: 'Vacinar',
    labels: const {_operator: 'Vacinar'},
    icon: TaIcons.needle,
    // OPER aplica só com delegação (Doc 7 "A"): precisa também de
    // health.apply na sessão (D4). O produtor aplica no gado dele.
    access: const UiAccess(
      permissions: {'health.apply'},
      roles: {'OPER', 'PROD', 'TECN', 'VETE'},
      legacyRoles: {'PROD', 'TECN', 'VETE'},
      creates: 'HEALTH',
    ),
    screen: (_, _) => const VaccinationScreen(),
    homeOrder: const {_management: 4, _field: 3, _operator: 3, _technical: 0},
    primaryIn: const {_technical},
  ),
  UiAction(
    id: 'birth',
    label: 'Nascimento',
    short: 'Nasceu',
    labels: const {_operator: 'Registrar nascimento'},
    icon: TaIcons.calf,
    access: const UiAccess(
      permissions: {'field.operate'},
      roles: _fieldCreators,
      legacyRoles: _fieldCreators,
    ),
    screen: (_, _) => const BirthScreen(),
    homeOrder: const {_management: 5, _field: 4, _operator: 4},
  ),
  UiAction(
    id: 'paddocks',
    label: 'Pastos',
    short: 'Mudar pasto',
    labels: const {_operator: 'Mudar de pasto', _field: 'Mudar de pasto'},
    icon: TaIcons.fence,
    access: const UiAccess(
      permissions: {'field.operate'},
      roles: _fieldCreators,
      legacyRoles: _fieldCreators,
      needs: 'PADDOCKS',
    ),
    // Gestão e Técnico consultam o mapa; no curral a tarefa é mudar o gado.
    // Plano só com consulta: mapa para todos.
    screen: (context, profile) =>
        Services.of(context).auth.offers('PADDOCKS') &&
            (UiProfileScope.styleOf(context).isGuided ||
                profile == _operator ||
                profile == _field)
        ? const MoveScreen()
        : const AreasScreen(),
    homeOrder: const {_management: 6, _field: 5, _operator: 5, _technical: 4},
  ),
  UiAction(
    id: 'shipments',
    label: 'Embarques',
    short: 'Caminhão',
    icon: TaIcons.truck,
    access: _shipmentsAccess,
    screen: (_, _) => const ShipmentScreen(),
    homeOrder: const {_management: 7, _field: 6, _operator: 6},
  ),
  const UiAction(
    id: 'pending',
    label: 'Pendências',
    icon: Icons.pending_actions_outlined,
    access: UiAccess.anySession,
    tab: ShellTab.pending,
    homeOrder: {_operator: 7},
  ),
  UiAction(
    id: 'death',
    label: 'Registrar morte',
    short: 'Morreu',
    icon: TaIcons.skull,
    access: deathAccess,
    screen: (_, _) => const DeathScreen(),
    homeOrder: const {_management: 8, _field: 8, _operator: 8, _technical: 7},
  ),
  UiAction(
    id: 'trough',
    label: 'Leitura de cocho',
    short: 'Cocho',
    labels: const {_operator: 'Ler o cocho', _field: 'Ler o cocho'},
    icon: TaIcons.trough,
    access: troughAccess,
    screen: (_, _) => const TroughScreen(),
    homeOrder: const {_management: 9, _field: 9, _operator: 9, _technical: 8},
  ),
  // Último em todo perfil: não muda o lugar do que já existia. O Início só a
  // desenha com algum atalho ligado e permitido (`homeActions`).
  UiAction(
    id: shortcutsActionId,
    label: 'Mais coisas',
    icon: Icons.more_horiz,
    access: const UiAccess(
      permissions: {'field.operate', 'health.apply', 'health.private'},
      roles: _shortcutRoles,
      legacyRoles: _shortcutRoles,
    ),
    screen: (_, _) => const ShortcutsScreen(),
    homeOrder: const {
      _management: 10,
      _field: 10,
      _operator: 10,
      _technical: 9,
    },
  ),
];

/// Ações do Início de quem está usando: as do perfil, sem a entrada de atalhos
/// quando não sobra nenhum atalho para mostrar.
List<UiAction> homeActions(
  UiProfile profile,
  AuthSession auth,
  UiPreferences ui,
) {
  final shortcuts = extraServices(profile, auth, ui).isNotEmpty;
  return [
    for (final a in homeActionsFor(homeActionCatalog, profile, auth))
      if (shortcuts || a.id != shortcutsActionId) a,
  ];
}

/// Serviços ligados que ainda não estão no Início deste perfil: o mesmo
/// serviço em dois lugares só confunde quem procura.
List<UiAction> extraServices(
  UiProfile profile,
  AuthSession auth,
  UiPreferences ui,
) {
  final home = {
    for (final a in homeActionsFor(homeActionCatalog, profile, auth)) a.id,
  };
  return [
    for (final a in visibleShortcuts(auth, ui))
      if (!home.contains(a.id)) a,
  ];
}
