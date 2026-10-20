import 'package:flutter/material.dart';

import '../theme/tokens.dart';

/// Estilo visual do app inteiro (Doc 20 §10). Independe do perfil: o perfil
/// decide **quais** blocos aparecem e em que ordem; o estilo decide cor,
/// tamanho e quanto cabe em cada tela. Nenhum dos dois concede ação.
///
/// Os dois estilos acessíveis vêm do Novo Design (`novo-design/`): Direção A
/// "Cartões grandes" e Direção B "Passo a passo".
enum UiStyle {
  standard(
    'Padrão',
    'O visual de sempre do app.',
    Icons.dashboard_outlined,
  ),
  cards(
    'Cartões grandes',
    'Letra maior, botões grandes e cores mais fortes.',
    Icons.view_agenda_outlined,
  ),
  guided(
    'Passo a passo',
    'Uma pergunta por tela e poucos botões, bem grandes.',
    Icons.directions_walk_outlined,
  );

  const UiStyle(this.label, this.description, this.icon);

  final String label;
  final String description;
  final IconData icon;

  TaPalette get palette => switch (this) {
    UiStyle.standard => TaPalette.standard,
    UiStyle.cards => TaPalette.cards,
    UiStyle.guided => TaPalette.guided,
  };

  TaMetricSet get metrics => switch (this) {
    UiStyle.standard => TaMetricSet.standard,
    UiStyle.cards => TaMetricSet.cards,
    UiStyle.guided => TaMetricSet.guided,
  };

  /// Sem barra inferior: as telas abrem a partir do Início, com "Início"
  /// sempre no alto, e formulários seguem uma pergunta por tela.
  bool get isGuided => this == UiStyle.guided;

  /// Troca cores e medidas lidas por `TaColors`/`TaMetrics`. Quem chama é o
  /// app, antes de reconstruir a árvore inteira (`SoberanoApp`).
  void apply() {
    TaColors.palette = palette;
    TaMetrics.current = metrics;
  }

  /// Valor gravado no aparelho. Nome do enum, nunca o rótulo.
  String get storageValue => name;

  static UiStyle? fromStorage(String? raw) =>
      raw == null ? null : values.asNameMap()[raw];
}
