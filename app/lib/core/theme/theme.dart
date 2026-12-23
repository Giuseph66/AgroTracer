import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../ui_profile/ui_style.dart';
import 'tokens.dart';

/// Tamanhos de texto de cada estilo. Padrão segue o app original; os dois
/// estilos acessíveis não descem de 16px e usam 20px+ no corpo (Novo Design).
class _TypeScale {
  const _TypeScale({
    required this.display,
    required this.displayMedium,
    required this.headline,
    required this.titleLarge,
    required this.titleMedium,
    required this.eyebrow,
    required this.bodyLarge,
    required this.bodyMedium,
    required this.bodySmall,
    required this.label,
    required this.mono,
    required this.monoSmall,
  });

  final double display;
  final double displayMedium;
  final double headline;
  final double titleLarge;
  final double titleMedium;
  final double eyebrow;
  final double bodyLarge;
  final double bodyMedium;
  final double bodySmall;
  final double label;
  final double mono;
  final double monoSmall;

  static const standard = _TypeScale(
    display: 40,
    displayMedium: 28,
    headline: 22,
    titleLarge: 18,
    titleMedium: 16,
    eyebrow: 12,
    bodyLarge: 16,
    bodyMedium: 14,
    bodySmall: 12,
    label: 16,
    mono: 13,
    monoSmall: 11,
  );

  static const cards = _TypeScale(
    display: 48,
    displayMedium: 32,
    headline: 26,
    titleLarge: 24,
    titleMedium: 20,
    eyebrow: 16,
    bodyLarge: 20,
    bodyMedium: 18,
    bodySmall: 16,
    label: 20,
    mono: 17,
    monoSmall: 16,
  );

  static const guided = _TypeScale(
    display: 52,
    displayMedium: 36,
    headline: 30,
    titleLarge: 28,
    titleMedium: 22,
    eyebrow: 17,
    bodyLarge: 22,
    bodyMedium: 20,
    bodySmall: 18,
    label: 24,
    mono: 18,
    monoSmall: 16,
  );
}

/// Tema do app no estilo pedido. As cores vêm da paleta já aplicada em
/// [TaColors] (`UiStyle.apply`), então os dois sempre concordam.
ThemeData buildTaTheme([UiStyle style = UiStyle.standard]) {
  final standard = style == UiStyle.standard;
  final scale = switch (style) {
    UiStyle.standard => _TypeScale.standard,
    UiStyle.cards => _TypeScale.cards,
    UiStyle.guided => _TypeScale.guided,
  };
  final display = GoogleFonts.archivoBlack();
  // Atkinson Hyperlegible: desenhada para baixa visão — 0/O, 1/l/I e 5/S não
  // se confundem, o que importa para número de brinco lido em voz alta.
  final body = standard
      ? GoogleFonts.archivo()
      : GoogleFonts.atkinsonHyperlegibleNext();
  final mono = GoogleFonts.splineSansMono();
  final ink = TaColors.ink;
  final inkSoft = TaColors.inkSoft;

  final textTheme = TextTheme(
    displayLarge: display.copyWith(fontSize: scale.display, height: 1.05, color: ink),
    displayMedium: display.copyWith(fontSize: scale.displayMedium, height: 1.1, color: ink),
    headlineMedium: display.copyWith(fontSize: scale.headline, height: 1.15, color: ink),
    titleLarge: body.copyWith(fontSize: scale.titleLarge, fontWeight: FontWeight.w700, color: ink),
    titleMedium: body.copyWith(fontSize: scale.titleMedium, fontWeight: FontWeight.w700, color: ink),
    titleSmall: body.copyWith(
        fontSize: scale.eyebrow,
        fontWeight: standard ? FontWeight.w700 : FontWeight.w800,
        letterSpacing: standard ? 1.2 : .96,
        color: inkSoft), // "eyebrow" em caixa alta
    bodyLarge: body.copyWith(fontSize: scale.bodyLarge, height: 1.4, color: ink),
    bodyMedium: body.copyWith(fontSize: scale.bodyMedium, height: 1.4, color: ink),
    bodySmall: body.copyWith(fontSize: scale.bodySmall, height: 1.35, color: inkSoft),
    labelLarge: body.copyWith(fontSize: scale.label, fontWeight: standard ? FontWeight.w700 : FontWeight.w800),
    labelMedium: mono.copyWith(fontSize: scale.mono, color: inkSoft), // códigos RFID, horas
    labelSmall: mono.copyWith(fontSize: scale.monoSmall, color: inkSoft),
  );

  // Estilo de componente "fechado" (inherit: false), igual ao que o Material
  // usa por padrão: ao trocar de estilo, o texto de botão é interpolado entre
  // dois estilos e o Flutter recusa interpolar inherit diferente.
  final label = textTheme.labelLarge!.copyWith(inherit: false);

  final tap = TaMetrics.tap;
  final controlBorder = TaMetrics.controlBorder;
  final dark = TaColors.palette.brightness == Brightness.dark;
  final buttonShape = RoundedRectangleBorder(
    borderRadius: BorderRadius.all(standard ? TaRadius.rMd : const Radius.circular(20)),
  );
  // Nos estilos acessíveis o amarelo ganha contorno escuro: o botão continua
  // reconhecível para quem não distingue bem o amarelo do papel.
  final yellowSide = standard
      ? BorderSide.none
      : BorderSide(color: TaColors.stamp, width: 2);

  final colorScheme = dark
      ? ColorScheme.dark(
          primary: TaColors.tagYellow,
          onPrimary: TaColors.stamp,
          secondary: TaColors.sage,
          onSecondary: TaColors.paperDim,
          surface: TaColors.paper,
          onSurface: ink,
          surfaceContainerHighest: TaColors.paper,
          error: TaColors.clay,
          onError: TaColors.onClay,
          outline: TaColors.edge,
        )
      : ColorScheme.light(
          primary: TaColors.tagYellow,
          onPrimary: TaColors.stamp,
          secondary: TaColors.sage,
          onSecondary: Colors.white,
          surface: TaColors.paper,
          onSurface: ink,
          error: TaColors.clay,
          onError: TaColors.onClay,
          outline: standard ? TaColors.line : TaColors.edge,
        );

  return ThemeData(
    useMaterial3: true,
    brightness: TaColors.palette.brightness,
    // No navegador do computador o Flutter encolhe os botões; o alvo de luva
    // vale em qualquer lugar.
    visualDensity: VisualDensity.standard,
    scaffoldBackgroundColor: TaColors.paperDim,
    colorScheme: colorScheme,
    textTheme: textTheme,
    splashFactory: InkSparkle.splashFactory,
    materialTapTargetSize: standard ? null : MaterialTapTargetSize.padded,
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: TaColors.tagYellow,
        foregroundColor: TaColors.stamp,
        disabledBackgroundColor: standard ? null : TaColors.line,
        disabledForegroundColor: standard ? null : inkSoft,
        minimumSize: Size(64, tap), // alvo de luva
        padding: standard ? null : const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
        iconSize: standard ? null : TaMetrics.icon,
        shape: buttonShape,
        side: yellowSide,
        textStyle: label,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: ink,
        minimumSize: Size(64, tap),
        padding: standard ? null : const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
        iconSize: standard ? null : TaMetrics.icon,
        side: BorderSide(color: standard ? TaColors.ink : TaColors.edge, width: controlBorder),
        shape: buttonShape,
        textStyle: label,
      ),
    ),
    textButtonTheme: standard
        ? null
        : TextButtonThemeData(
            style: TextButton.styleFrom(
              foregroundColor: ink,
              minimumSize: Size(64, tap * .8),
              textStyle: label,
              iconSize: TaMetrics.icon,
            ),
          ),
    iconButtonTheme: standard
        ? null
        : IconButtonThemeData(
            style: IconButton.styleFrom(
              minimumSize: Size.square(tap * .8),
              iconSize: TaMetrics.icon,
            ),
          ),
    // Sem o véu do Material ao rolar: ele puxa o verde para o marrom.
    appBarTheme: standard
        ? const AppBarTheme(scrolledUnderElevation: 0)
        : AppBarTheme(
            scrolledUnderElevation: 0,
            backgroundColor: TaColors.pasture,
            foregroundColor: TaColors.paperInk,
            toolbarHeight: tap,
            iconTheme: IconThemeData(size: TaMetrics.icon, color: TaColors.paperInk),
            titleTextStyle: textTheme.titleLarge!.copyWith(color: TaColors.paperInk),
          ),
    inputDecorationTheme: standard
        ? null
        : InputDecorationTheme(
            filled: true,
            fillColor: TaColors.paper,
            contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 20),
            labelStyle: textTheme.bodyLarge!.copyWith(color: inkSoft),
            floatingLabelStyle: textTheme.bodyLarge!.copyWith(color: ink, fontWeight: FontWeight.w700),
            hintStyle: textTheme.bodyMedium!.copyWith(color: inkSoft),
            border: OutlineInputBorder(
              borderRadius: const BorderRadius.all(TaRadius.rMd),
              borderSide: BorderSide(color: TaColors.edge, width: 2),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: const BorderRadius.all(TaRadius.rMd),
              borderSide: BorderSide(color: TaColors.edge, width: 2),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: const BorderRadius.all(TaRadius.rMd),
              borderSide: BorderSide(color: dark ? TaColors.tagYellow : TaColors.ink, width: 3),
            ),
          ),
    checkboxTheme: standard
        ? null
        : CheckboxThemeData(
            visualDensity: const VisualDensity(horizontal: 2, vertical: 2),
            side: BorderSide(color: TaColors.edge, width: 2.5),
            fillColor: WidgetStateProperty.resolveWith(
              (states) => states.contains(WidgetState.selected) ? TaColors.tagYellow : null,
            ),
            checkColor: WidgetStatePropertyAll(TaColors.stamp),
          ),
    snackBarTheme: standard
        ? null
        : SnackBarThemeData(
            behavior: SnackBarBehavior.floating,
            backgroundColor: dark ? TaColors.paperInk : TaColors.pasture,
            contentTextStyle: textTheme.bodyLarge!.copyWith(
              color: dark ? TaColors.paperDim : TaColors.paperInk,
              fontWeight: FontWeight.w700,
            ),
          ),
    dialogTheme: standard
        ? null
        : DialogThemeData(
            backgroundColor: TaColors.paper,
            titleTextStyle: textTheme.titleLarge,
            contentTextStyle: textTheme.bodyLarge,
          ),
    bottomSheetTheme: standard ? null : BottomSheetThemeData(backgroundColor: TaColors.paperDim),
    listTileTheme: standard
        ? null
        : ListTileThemeData(
            minTileHeight: tap,
            titleTextStyle: textTheme.titleMedium,
            subtitleTextStyle: textTheme.bodySmall,
            iconColor: ink,
          ),
    dividerTheme: DividerThemeData(color: TaColors.line, thickness: standard ? 1 : 1.5, space: 1),
    cardTheme: CardThemeData(
      color: TaColors.paper,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: const BorderRadius.all(TaRadius.rLg),
        side: BorderSide(color: TaColors.line, width: TaMetrics.cardBorder),
      ),
    ),
  );
}
