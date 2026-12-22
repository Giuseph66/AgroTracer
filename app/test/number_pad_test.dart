import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/theme/tokens.dart';
import 'package:traceagro_app/core/widgets/guided.dart';
import 'package:traceagro_app/core/widgets/number_pad.dart';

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
}
