import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/theme/tokens.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/guided.dart';
import 'package:traceagro_app/core/widgets/number_pad.dart';
import 'package:traceagro_app/features/birth/birth_screen.dart';

import 'support/test_session.dart';

// Regressão: num celular comum o 0 e o apagar ficavam abaixo da dobra. Quem não
// lê não descobre que a tela rola, e não conseguia digitar "350".
void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  for (final (size, scale) in const [
    (Size(360, 640), 1.0),
    (Size(360, 740), 1.0),
    (Size(360, 740), 1.4),
    (Size(412, 870), 1.0),
    (Size(412, 870), 1.4),
  ]) {
    testWidgets('o teclado inteiro cabe em $size, letra $scale', (
      tester,
    ) async {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final services = await signedInServices(['OPER']);
      addTearDown(services.dispose);
      await tester.pumpWidget(
        appWith(
          services,
          textScaler: TextScaler.linear(scale),
          GuidedSteps(
            title: 'Pesar',
            finishLabel: 'Gravar',
            finishIcon: Icons.check,
            onFinish: () {},
            steps: [
              GuidedStep(
                question: 'Quanto?',
                canAdvance: false,
                blockedReason: 'Digite.',
                builder: (_) => Column(
                  children: [
                    const NumberDisplay(value: '35', unit: 'kg'),
                    const SizedBox(height: TaSpace.sm),
                    NumberPad(value: '35', decimal: true, onChanged: (_) {}),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();
      final footer = tester.getTopLeft(find.byType(GuidedFooter)).dy;
      for (final key in ['0', ',', 'erase', '9']) {
        final box = tester.getRect(find.byKey(ValueKey('pad-$key')));
        expect(box.bottom, lessThanOrEqualTo(footer), reason: key);
        expect(box.height, greaterThanOrEqualTo(56));
      }
    });
  }

  for (final (size, scale) in const [
    (Size(360, 640), 1.0),
    (Size(360, 640), 1.4),
    (Size(360, 740), 1.0),
    (Size(360, 740), 1.4),
  ]) {
    testWidgets('a busca no meio dos passos cabe em $size, letra $scale', (
      tester,
    ) async {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final services = await signedInServices(['OPER'], style: UiStyle.guided);
      addTearDown(services.dispose);
      await seedHerd(
        services,
        animals: [for (var n = 4201; n < 4215; n++) testAnimal('$n')],
      );
      await tester.pumpWidget(
        appWith(
          services,
          const BirthScreen(),
          textScaler: TextScaler.linear(scale),
        ),
      );
      await tester.pumpAndSettle();
      final footer = tester.getTopLeft(find.byType(GuidedFooter)).dy;
      final last = find.byKey(const ValueKey('pad-9'));
      final before = tester.getRect(last);
      expect(before.bottom, lessThanOrEqualTo(footer + 0.5));
      expect(
        tester.getRect(find.byKey(const ValueKey('pad-0'))).bottom,
        lessThanOrEqualTo(footer + 0.5),
      );
      for (final key in '4207'.split('')) {
        await tester.tap(find.byKey(ValueKey('pad-$key')));
        await tester.pumpAndSettle();
        expect(tester.getRect(last), before, reason: 'depois do $key');
      }
      final row = find.byKey(const ValueKey('animal-row-animal-4207'));
      // A fonte de teste é mais larga que a real e pode empurrar a linha.
      await tester.ensureVisible(row);
      await tester.pumpAndSettle();
      await tester.tap(row);
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('birth-change-mother')), findsOneWidget);
    });
  }

  // Regressão (S20 FE): com brinco e aviso de carência em cima, o "Pronto!" e o
  // "Guardado no aparelho" ficavam abaixo da dobra.
  testWidgets('pronto com alerta aparece inteiro em 360x800', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    tester.view.viewPadding = const FakeViewPadding(top: 35, bottom: 45);
    tester.view.padding = const FakeViewPadding(top: 35, bottom: 45);
    addTearDown(tester.view.reset);
    final services = await signedInServices(['OPER']);
    addTearDown(services.dispose);
    await tester.pumpWidget(
      appWith(
        services,
        GuidedDoneScreen(
          title: 'Pronto!',
          message: 'Peso guardado.',
          picture: const SizedBox(height: 250),
          alarm: true,
          againLabel: 'Pesar outro',
          againIcon: Icons.scale,
          onAgain: () {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    final foot = tester
        .getTopLeft(find.byKey(const ValueKey('guided-done-home')))
        .dy;
    expect(
      tester.getBottomLeft(find.text('Guardado no aparelho')).dy,
      lessThan(foot),
    );
  });
}
