import 'package:flutter/material.dart';

import '../../core/widgets/ta_icons.dart';

/// Sobre o que é o aviso: decide a segunda pergunta.
enum NoticeAbout { animal, paddock, nothing }

/// O que se pode avisar do campo (`FIELD_NOTICE`). `wire` é o valor da API.
enum NoticeKind {
  sick('SICK', 'Animal doente', TaIcons.sickness, NoticeAbout.animal, true),
  foundDead(
    'FOUND_DEAD',
    'Achei morto',
    TaIcons.skull,
    NoticeAbout.animal,
    true,
  ),
  missing('MISSING', 'Sumiu', Icons.search_off, NoticeAbout.animal, true),
  lostTag('LOST_TAG', 'Brinco caiu', TaIcons.tag, NoticeAbout.animal, false),
  noWater('NO_WATER', 'Falta água', TaIcons.water, NoticeAbout.paddock, true),
  brokenFence(
    'BROKEN_FENCE',
    'Cerca caída',
    TaIcons.fence,
    NoticeAbout.paddock,
    false,
  ),
  other('OTHER', 'Outra coisa', Icons.more_horiz, NoticeAbout.nothing, false);

  const NoticeKind(this.wire, this.label, this.icon, this.about, this.urgent);

  final String wire;
  final String label;
  final IconData icon;
  final NoticeAbout about;

  /// Pede alguém hoje (mesma lista do alerta da API).
  final bool urgent;

  static NoticeKind? fromWire(Object? wire) =>
      NoticeKind.values.where((k) => k.wire == wire).firstOrNull;
}
