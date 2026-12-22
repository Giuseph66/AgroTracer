import 'package:flutter/material.dart';

import '../../core/theme/tokens.dart';
import '../../core/widgets/ta_icons.dart';

/// Figura, palavra e cores de cada momento da viagem: as mesmas na fazenda e
/// com o motorista.
(IconData, String, Color, Color) tripStatus(String status) => switch (status) {
  'DISPATCHED' => (TaIcons.truck, 'Na estrada', TaColors.sky, TaColors.skyBg),
  'RECEIVED' => (Icons.check_circle, 'Chegou', TaColors.sage, TaColors.sageBg),
  'RECEIVED_WITH_DISCREPANCY' => (
    Icons.warning_amber_rounded,
    'Chegou com diferença',
    TaColors.clay,
    TaColors.clayBg,
  ),
  'CANCELLED' => (
    Icons.block,
    'Cancelado',
    TaColors.inkSoft,
    TaColors.paperDim,
  ),
  'DRAFT' => (Icons.schedule, 'Em preparo', TaColors.amber, TaColors.amberBg),
  _ => (Icons.schedule, 'Não saiu', TaColors.inkSoft, TaColors.paperDim),
};
