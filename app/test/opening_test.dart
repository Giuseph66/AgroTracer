import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/core/widgets/cattle_truck.dart';
import 'package:traceagro_app/features/opening/opening_gate.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  Future<AppServices> open(
    WidgetTester tester, {
    bool ready = true,
    bool driver = false,
  }) async {
    final api = FakeApi([driver ? 'TRAN' : 'OPER']);
    final services = AppServices(
      session: AuthSession(
        baseUrl: 'https://base.traceagro.test',
        client: api.client,
      ),
      voice: Voice(engine: RecordingVoice(), autoByDefault: true),
      client: api.client,
    );
    addTearDown(services.dispose);
    await services.ui.init();
    if (driver) await services.auth.pair('40719352');
    if (ready) await services.auth.bootstrap();
    await tester.pumpWidget(
      appWith(services, const OpeningGate(child: Text('entrada'))),
    );
    await tester.pump();
    return services;
  }

  testWidgets('toca inteira e sai sozinha', (tester) async {
    await open(tester);
    expect(find.text('entrada'), findsNothing);
    await tester.pump(const Duration(seconds: 3));
    expect(find.text('Peixes'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.text('entrada'), findsOneWidget);
    expect(find.text('Peixes'), findsNothing);
  });

  testWidgets('quem entrou como motorista vê o caminhão, não os bichos', (
    tester,
  ) async {
    final services = await open(tester, ready: false, driver: true);
    await tester.pump(const Duration(seconds: 3));
    expect(find.byType(RouteScene), findsOneWidget);
    expect(find.text('Bovinos'), findsNothing);
    services.sync.stop();
  });

  testWidgets('um toque pula', (tester) async {
    await open(tester);
    await tester.tapAt(const Offset(100, 100));
    await tester.pumpAndSettle(const Duration(milliseconds: 50));
    expect(find.text('entrada'), findsOneWidget);
  });

  testWidgets('espera o app ficar pronto, mesmo já tocada', (tester) async {
    final services = await open(tester, ready: false);
    await tester.pump(const Duration(seconds: 6));
    expect(find.text('entrada'), findsNothing);
    await services.auth.bootstrap();
    await tester.pumpAndSettle();
    expect(find.text('entrada'), findsOneWidget);
  });

  testWidgets('com as animações desligadas não há espetáculo', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await open(tester);
    await tester.pump();
    expect(find.text('entrada'), findsOneWidget);
    expect(tester.hasRunningAnimations, isFalse);
  });
}
