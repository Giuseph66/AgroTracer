import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/ui_profile/ui_action.dart';
import '../../core/ui_profile/ui_preferences.dart';
import '../../core/widgets/ta_icons.dart';
import '../brete/animal_note_screen.dart';
import '../brete/sort_screen.dart';
import '../field/call_screen.dart';
import '../field/field_screens.dart';
import '../field/my_day_screen.dart';
import '../field/weaning_screen.dart';
import '../notice/notice_screen.dart';
import '../pass/brucellosis_screen.dart';
import '../pass/pass_screen.dart';
import '../shipment/loading_screen.dart';
import '../tasks/task_board.dart' show tasksAccess;
import '../tasks/tasks_screen.dart';
import '../trough/trough_screen.dart';

const _fieldTeam = {'OPER', 'PROD', 'TECN'};
const _withVet = {'OPER', 'PROD', 'TECN', 'VETE'};

/// Regra da vacinação (só OPER com delegação) cortada a quem também pode pôr
/// o número oficial (Doc 7: sem VETE).
const vaccineAndOfficialAccess = UiAccess(
  permissions: {'health.apply'},
  roles: _fieldTeam,
  legacyRoles: {'PROD', 'TECN'},
  creates: 'HEALTH',
);

const brucellosisAccess = UiAccess(
  permissions: {'field.operate', 'health.apply'},
  roles: _withVet,
  legacyRoles: _withVet,
  creates: 'HEALTH',
);

const severalServicesAccess = UiAccess(
  permissions: {'field.operate'},
  roles: _fieldTeam,
  legacyRoles: _fieldTeam,
);

/// Escore é manejo (Doc 7): os quatro que mexem no rebanho.
const bodyScoreAccess = UiAccess(
  permissions: {'field.operate', 'health.apply', 'health.private'},
  roles: _withVet,
  legacyRoles: _withVet,
  area: 'HERD',
);

/// O toque é de quem entende: técnico ou veterinário, mais restrito que a API.
const pregnancyAccess = UiAccess(
  permissions: {'field.operate', 'health.apply', 'health.private'},
  roles: {'TECN', 'VETE'},
  legacyRoles: {'TECN', 'VETE'},
  area: 'REPRODUCTION',
  creates: 'REPRODUCTION',
);

const breedingAccess = UiAccess(
  permissions: {'field.operate', 'health.apply', 'health.private'},
  roles: _withVet,
  legacyRoles: _withVet,
  area: 'REPRODUCTION',
  creates: 'REPRODUCTION',
);

/// Atalhos opcionais: caminhos mais curtos para serviços que já existem. Cada
/// pessoa liga e desliga os seus em Ajustes; a permissão sempre filtra antes.
final shortcutCatalog = <UiAction>[
  UiAction(
    id: 'tasks',
    label: 'Tarefas de hoje',
    icon: Icons.checklist,
    access: tasksAccess,
    screen: (_, _) => const TasksScreen(),
  ),
  UiAction(
    id: 'vaccine-official',
    label: 'Vacina e brinco oficial',
    icon: TaIcons.needle,
    access: vaccineAndOfficialAccess,
    screen: (_, _) => const PassScreen(
      services: {PassService.vaccinate, PassService.official},
    ),
  ),
  UiAction(
    id: 'brucellosis',
    label: 'Bezerras da brucelose',
    icon: TaIcons.calf,
    access: brucellosisAccess,
    screen: (_, _) => const BrucellosisScreen(),
  ),
  UiAction(
    id: 'notice',
    label: 'Avisar o patrão',
    icon: Icons.campaign,
    access: noticeAccess,
    screen: (_, _) => const NoticeScreen(),
  ),
  UiAction(
    id: 'several',
    label: 'Vários serviços',
    icon: Icons.view_list,
    access: severalServicesAccess,
    screen: (_, _) => const PassScreen(),
  ),
  UiAction(
    id: 'loading',
    label: 'Carregar o caminhão',
    icon: TaIcons.truck,
    access: loadingAccess,
    screen: (_, _) => const LoadingScreen(),
  ),
  UiAction(
    id: 'trough',
    label: 'Ler o cocho',
    icon: TaIcons.trough,
    access: troughAccess,
    screen: (_, _) => const TroughScreen(),
  ),
  UiAction(
    id: 'sort',
    label: 'Apartar no brete',
    icon: TaIcons.gate,
    access: severalServicesAccess,
    screen: (_, _) => const SortScreen(),
  ),
  UiAction(
    id: 'body-score',
    label: 'Magro ou gordo',
    icon: TaIcons.cow,
    access: bodyScoreAccess,
    screen: (_, _) => const AnimalNoteScreen(AnimalNote.bodyScore),
  ),
  UiAction(
    id: 'breeding',
    label: 'Anotar cobertura',
    icon: Icons.favorite_outline,
    access: breedingAccess,
    screen: (_, _) => const AnimalNoteScreen(AnimalNote.breeding),
  ),
  UiAction(
    id: 'pregnancy',
    label: 'Prenha ou vazia',
    icon: TaIcons.calf,
    access: pregnancyAccess,
    screen: (_, _) => const AnimalNoteScreen(AnimalNote.pregnancy),
  ),
  UiAction(
    id: 'heat',
    label: 'Vaca no cio',
    icon: Icons.local_fire_department_outlined,
    access: breedingAccess,
    screen: (_, _) => const AnimalNoteScreen(AnimalNote.heat),
  ),
  UiAction(
    id: 'weaning',
    label: 'Desmamar',
    icon: TaIcons.calf,
    access: bodyScoreAccess,
    screen: (_, _) => const WeaningScreen(),
  ),
  UiAction(
    id: 'supply',
    label: 'Sal ou ração',
    icon: TaIcons.trough,
    access: paddockRoutineAccess,
    screen: (_, _) => const SupplyScreen(),
  ),
  UiAction(
    id: 'count',
    label: 'Contar o pasto',
    icon: TaIcons.cow,
    access: paddockRoutineAccess,
    screen: (_, _) => const CountScreen(),
  ),
  UiAction(
    id: 'round',
    label: 'Ronda do pasto',
    icon: TaIcons.fence,
    access: paddockRoutineAccess,
    screen: (_, _) => const RoundScreen(),
  ),
  UiAction(
    id: 'rain',
    label: 'Anotar chuva',
    icon: Icons.water_drop,
    access: rainAccess,
    screen: (_, _) => const RainScreen(),
  ),
  UiAction(
    id: 'my-day',
    label: 'Meu dia',
    icon: Icons.today,
    access: rainAccess,
    screen: (_, _) => const MyDayScreen(),
  ),
  UiAction(
    id: 'call',
    label: 'Chamar o responsável',
    icon: Icons.call,
    access: callAccess,
    screen: (_, _) => const CallScreen(),
  ),
];

/// Os que a sessão pode usar, ligados ou não.
List<UiAction> allowedShortcuts(AuthSession auth) => [
  for (final a in shortcutCatalog)
    if (a.access.allows(auth)) a,
];

/// Os que aparecem: permitidos e ligados por quem está usando.
List<UiAction> visibleShortcuts(AuthSession auth, UiPreferences ui) => [
  for (final a in allowedShortcuts(auth))
    if (!ui.shortcutsOff.contains(a.id)) a,
];
