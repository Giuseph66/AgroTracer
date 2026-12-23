import 'ui_profile.dart';

/// Ordem de avaliação do perfil automático (Doc 20 §6.1). O primeiro grupo
/// com algum papel da sessão vence: quem acumula papéis recebe a apresentação
/// do papel mais amplo, e pode trocar em Ajustes.
const _rolePriority = <(Set<String>, UiProfile)>[
  ({'ADMO', 'ADMP', 'PROD'}, UiProfile.management),
  ({'VETE'}, UiProfile.technical),
  ({'TECN'}, UiProfile.field),
  ({'OPER'}, UiProfile.operator),
  ({'AUDI', 'CERT'}, UiProfile.management),
  ({'TRAN', 'FRIG'}, UiProfile.field),
];

/// Modos que servem aos papéis de quem está na sessão. Gestão e Técnico contam
/// de avisos e de sanidade que o operador não acompanha: para ele seriam só um
/// Início pior. Continua sendo apresentação; quem dá permissão é o papel.
/// O site usa a mesma regra em `uiModesFor` (`web/src/lib/roles.ts`).
Set<UiProfile> allowedUiProfiles(Iterable<String> roles) {
  final held = roles.toSet();
  bool any(Set<String> wanted) => wanted.any(held.contains);
  return {
    UiProfile.field,
    UiProfile.operator,
    if (any(const {'VETE', 'TECN', 'PROD', 'ADMO', 'ADMP'}))
      UiProfile.technical,
    if (any(const {'ADMO', 'ADMP', 'PROD', 'AUDI', 'CERT'}))
      UiProfile.management,
  };
}

/// Perfil recomendado para quem ainda não escolheu um. Só organiza a tela:
/// não lê nem altera permissões.
UiProfile defaultUiProfileFor(Iterable<String> roles) {
  final held = roles.toSet();
  for (final (group, profile) in _rolePriority) {
    if (group.any(held.contains)) return profile;
  }
  return UiProfile.field;
}
