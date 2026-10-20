import 'package:flutter/material.dart';

/// Design tokens do Soberano.
///
/// Identidade: "brinco de gado" — amarelo estampado sobre verde-pasto profundo
/// e papel quente. Alto contraste para uso sob sol; alvos grandes para luva.
///
/// As cores vêm da paleta do estilo visual em uso (`UiStyle`, Doc 20 §10):
/// Padrão (a original), Cartões grandes (clara, contraste ≥ 7:1) e Passo a
/// passo (verde-pasto escuro). Telas leem `TaColors.*` sempre; quem troca a
/// paleta é o app inteiro, de uma vez — nunca uma tela sozinha.
@immutable
class TaPalette {
  const TaPalette({
    required this.brightness,
    required this.pasture,
    required this.pastureDeep,
    required this.pastureInk,
    required this.paper,
    required this.paperDim,
    required this.tagYellow,
    required this.tagYellowDeep,
    required this.stamp,
    required this.clay,
    required this.clayBg,
    required this.onClay,
    required this.clayOnDark,
    required this.sage,
    required this.sageBg,
    required this.sky,
    required this.skyBg,
    required this.amber,
    required this.amberBg,
    required this.ink,
    required this.inkSoft,
    required this.paperInk,
    required this.paperInkSoft,
    required this.line,
    required this.edge,
    required this.online,
  });

  final Brightness brightness;
  final Color pasture;
  final Color pastureDeep;

  /// Verde da marca como texto/ícone sobre cartão (números, ícones de bloco).
  /// No Passo a passo o cartão é escuro e o verde precisa clarear.
  final Color pastureInk;
  final Color paper;
  final Color paperDim;
  final Color tagYellow;
  final Color tagYellowDeep;
  final Color stamp;
  final Color clay;
  final Color clayBg;

  /// Texto sobre botão/faixa preenchida de [clay].
  final Color onClay;

  /// Alerta escrito sobre o verde-pasto (tela de entrada, leitura).
  final Color clayOnDark;
  final Color sage;
  final Color sageBg;
  final Color sky;
  final Color skyBg;

  /// "Esperando envio": guardado no aparelho, ainda não subiu.
  final Color amber;
  final Color amberBg;
  final Color ink;
  final Color inkSoft;
  final Color paperInk;
  final Color paperInkSoft;
  final Color line;

  /// Borda de controle (botão contornado, campo, cartão tocável).
  final Color edge;

  /// Ponto "conectado" sobre o verde-pasto.
  final Color online;

  /// A paleta original do app.
  static const standard = TaPalette(
    brightness: Brightness.light,
    pasture: Color(0xFF1A2E1D),
    pastureDeep: Color(0xFF122015),
    pastureInk: Color(0xFF1A2E1D),
    paper: Color(0xFFFAF7F0),
    paperDim: Color(0xFFF0EBDF),
    tagYellow: Color(0xFFF2B90D),
    tagYellowDeep: Color(0xFFC79104),
    stamp: Color(0xFF17190F),
    clay: Color(0xFFB4552D),
    clayBg: Color(0xFFF6E3D9),
    onClay: Color(0xFFFFFFFF),
    clayOnDark: Color(0xFFB4552D),
    sage: Color(0xFF5F7A4E),
    sageBg: Color(0xFFE4EADB),
    sky: Color(0xFF3E6B8C),
    skyBg: Color(0xFFDFE9F0),
    amber: Color(0xFFC79104),
    amberBg: Color(0xFFFBF0CE),
    ink: Color(0xFF1E211B),
    inkSoft: Color(0xFF5C6154),
    paperInk: Color(0xFFF4F1E6),
    paperInkSoft: Color(0xFFB9C2B0),
    line: Color(0xFFDDD6C6),
    edge: Color(0xFF1E211B),
    online: Color(0xFF8FD14F),
  );

  /// Cartões grandes: mesma identidade, texto colorido escurecido até 7:1
  /// sobre o fundo, borda escura no amarelo e âmbar próprio para "esperando".
  static const cards = TaPalette(
    brightness: Brightness.light,
    pasture: Color(0xFF1A2E1D),
    pastureDeep: Color(0xFF122015),
    pastureInk: Color(0xFF1A2E1D),
    paper: Color(0xFFFFFFFF),
    paperDim: Color(0xFFF7F2E6),
    tagYellow: Color(0xFFF2B90D),
    tagYellowDeep: Color(0xFF17190F),
    stamp: Color(0xFF17190F),
    clay: Color(0xFF7D2908),
    clayBg: Color(0xFFFBE5DA),
    onClay: Color(0xFFFFFFFF),
    clayOnDark: Color(0xFFFFB59A),
    sage: Color(0xFF25511A),
    sageBg: Color(0xFFE2F0D8),
    sky: Color(0xFF16466B),
    skyBg: Color(0xFFDCEBF7),
    amber: Color(0xFF6B4A00),
    amberBg: Color(0xFFFFF1C2),
    ink: Color(0xFF14170F),
    inkSoft: Color(0xFF3A3F31),
    paperInk: Color(0xFFFFFFFF),
    paperInkSoft: Color(0xFFDDE5D3),
    line: Color(0xFFCFC8B3),
    edge: Color(0xFF4A4F3F),
    online: Color(0xFF9BE06A),
  );

  /// Passo a passo: verde-pasto escuro em todas as telas, amarelo mais
  /// luminoso e cores de estado claras, para ler de longe e sob sol.
  static const guided = TaPalette(
    brightness: Brightness.dark,
    pasture: Color(0xFF0A140C),
    pastureDeep: Color(0xFF060D07),
    pastureInk: Color(0xFFB8E3A0),
    paper: Color(0xFF172A1A),
    paperDim: Color(0xFF0E1A10),
    tagYellow: Color(0xFFFFC933),
    tagYellowDeep: Color(0xFFFFC933),
    stamp: Color(0xFF17190F),
    clay: Color(0xFFFFB59A),
    clayBg: Color(0xFF3A1A10),
    onClay: Color(0xFF2A0F07),
    clayOnDark: Color(0xFFFFB59A),
    sage: Color(0xFFB8E3A0),
    sageBg: Color(0xFF1F3A18),
    sky: Color(0xFFA9D4F5),
    skyBg: Color(0xFF10304A),
    amber: Color(0xFFFFE08A),
    amberBg: Color(0xFF3D2E00),
    ink: Color(0xFFFFFFFF),
    inkSoft: Color(0xFFD8E0CE),
    paperInk: Color(0xFFFFFFFF),
    paperInkSoft: Color(0xFFD8E0CE),
    line: Color(0xFF37503B),
    edge: Color(0xFF8FA383),
    online: Color(0xFF9BE06A),
  );
}

abstract final class TaColors {
  /// Paleta em uso. Só `UiStyle.apply` troca, junto com o tema do app.
  static TaPalette palette = TaPalette.standard;
  static TaPalette get _palette => palette;

  // Ground
  static Color get pasture => _palette.pasture; // headers, nav
  static Color get pastureDeep => _palette.pastureDeep;
  static Color get pastureInk => _palette.pastureInk; // verde como texto
  static Color get paper => _palette.paper; // superfícies de cartão
  static Color get paperDim => _palette.paperDim; // fundo de página

  // Assinatura
  static Color get tagYellow => _palette.tagYellow; // ação primária
  static Color get tagYellowDeep => _palette.tagYellowDeep; // pressed / bordas
  static Color get stamp => _palette.stamp; // texto sobre amarelo

  // Semânticas
  static Color get clay => _palette.clay; // alerta, carência, conflito
  static Color get clayBg => _palette.clayBg;
  static Color get onClay => _palette.onClay;
  static Color get clayOnDark => _palette.clayOnDark;
  static Color get sage => _palette.sage; // ok, sincronizado
  static Color get sageBg => _palette.sageBg;
  static Color get sky => _palette.sky; // informação, envio em curso
  static Color get skyBg => _palette.skyBg;
  static Color get amber => _palette.amber; // esperando envio
  static Color get amberBg => _palette.amberBg;

  // Texto
  static Color get ink => _palette.ink; // texto sobre claro
  static Color get inkSoft => _palette.inkSoft;
  static Color get paperInk => _palette.paperInk; // texto sobre pasture
  static Color get paperInkSoft => _palette.paperInkSoft;

  static Color get line => _palette.line; // divisores
  static Color get edge => _palette.edge; // borda de controle
  static Color get online => _palette.online;
}

/// Medidas que mudam com o estilo visual: alvo de toque, barra inferior,
/// borda de cartão. Espaços e raios ([TaSpace], [TaRadius]) são fixos.
@immutable
class TaMetricSet {
  const TaMetricSet({
    required this.tap,
    required this.navHeight,
    required this.navIcon,
    required this.navLabel,
    required this.fab,
    required this.cardBorder,
    required this.controlBorder,
    required this.icon,
    required this.badgeIcon,
    required this.orb,
  });

  /// Altura mínima de botão (ação primária ≥ 56, AGENTS §2.5).
  final double tap;
  final double navHeight;
  final double navIcon;
  final double navLabel;

  /// Botão central "Ler brinco".
  final double fab;
  final double cardBorder;
  final double controlBorder;

  /// Ícone de linha/cartão.
  final double icon;

  /// Ícone do selo de sincronização.
  final double badgeIcon;

  /// Círculo de leitura/pesagem (o gesto mais frequente da tela).
  final double orb;

  static const standard = TaMetricSet(
    tap: 56,
    navHeight: 68,
    navIcon: 24,
    navLabel: 11,
    fab: 76,
    cardBorder: 1,
    controlBorder: 1.5,
    icon: 24,
    badgeIcon: 14,
    orb: 220,
  );

  static const cards = TaMetricSet(
    tap: 72,
    navHeight: 88,
    navIcon: 30,
    navLabel: 15,
    fab: 92,
    cardBorder: 2,
    controlBorder: 3,
    icon: 30,
    badgeIcon: 20,
    orb: 240,
  );

  static const guided = TaMetricSet(
    tap: 88,
    navHeight: 0,
    navIcon: 32,
    navLabel: 16,
    fab: 0,
    cardBorder: 2,
    controlBorder: 3,
    icon: 34,
    badgeIcon: 22,
    orb: 260,
  );
}

abstract final class TaMetrics {
  static TaMetricSet current = TaMetricSet.standard;
  static TaMetricSet get _set => current;

  static double get tap => _set.tap;
  static double get navHeight => _set.navHeight;
  static double get navIcon => _set.navIcon;
  static double get navLabel => _set.navLabel;
  static double get fab => _set.fab;
  static double get cardBorder => _set.cardBorder;
  static double get controlBorder => _set.controlBorder;
  static double get icon => _set.icon;
  static double get badgeIcon => _set.badgeIcon;
  static double get orb => _set.orb;
}

abstract final class TaSpace {
  static const double xs = 4;
  static const double sm = 8;
  static const double md = 16;
  static const double lg = 24;
  static const double xl = 32;
  static const double xxl = 48;
}

abstract final class TaRadius {
  static const double sm = 10;
  static const double md = 16;
  static const double lg = 24;
  static const Radius rSm = Radius.circular(sm);
  static const Radius rMd = Radius.circular(md);
  static const Radius rLg = Radius.circular(lg);
}
