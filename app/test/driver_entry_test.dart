import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/core/widgets/cattle_truck.dart';
import 'package:traceagro_app/features/auth/driver_entry.dart';
import 'package:traceagro_app/features/home/driver_home_screen.dart';
import 'package:traceagro_app/features/onboarding/onboarding_screen.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_api.dart';
import 'support/fake_positions.dart';
import 'support/test_session.dart';

/// Do botão do caminhão até a tela da viagem.
void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  Future<AppServices> enter(
    WidgetTester tester,
    FakeApi api, {
    bool byTruck = true,
  }) async {
    phone(tester, const Size(412, 915));
    final services = AppServices(
      session: AuthSession(
        baseUrl: 'https://base.traceagro.test',
        client: api.client,
      ),
      voice: Voice(engine: RecordingVoice(), autoByDefault: true),
      client: api.client,
      positions: FakePositions(),
    );
    addTearDown(services.dispose);
    await services.ui.init();
    await services.auth.restore();
    await services.auth.bootstrap();
    await tester.pumpWidget(appWith(services, const AuthGate()));
    await tester.pumpAndSettle();
    if (byTruck) {
      await tester.tap(find.byKey(const ValueKey('login-driver')));
      await tester.pumpAndSettle();
    }
    for (final digit in '40719352'.split('')) {
      await tester.tap(find.byKey(ValueKey('pad-$digit')));
      await tester.pump();
    }
    await tester.pump();
    return services;
  }

  testWidgets('código do motorista: o caminhão cruza e a viagem já está lá', (
    tester,
  ) async {
    final services = await enter(tester, FakeApi(['TRAN']));
    // Primeiro o caminhão sai da entrada; só então vem a rota.
    expect(find.byType(TruckCrossing), findsNothing);
    await tester.pump(DriverSign.departure);
    await tester.pump();
    expect(find.byType(TruckCrossing), findsOneWidget);
    expect(find.byType(DriverHomeScreen), findsOneWidget);
    expect(find.byType(OnboardingScreen), findsNothing);
    final home = tester.state(find.byType(DriverHomeScreen));

    await tester.pump(
      TruckCrossing.duration + const Duration(milliseconds: 100),
    );
    await tester.pump();
    expect(find.byType(TruckCrossing), findsNothing);
    // A tela de baixo é a mesma: não recomeçou.
    expect(tester.state(find.byType(DriverHomeScreen)), same(home));
    services.sync.stop();
  });

  testWidgets('o caminhão não passa da borda da placa', (tester) async {
    phone(tester, const Size(412, 915));
    final sign = GlobalKey<DriverSignState>();
    Widget build({bool leaving = false}) => MaterialApp(
      home: Scaffold(
        body: DriverSign(
          key: sign,
          leaving: leaving,
          child: const SizedBox(height: 40),
        ),
      ),
    );

    Future<void> watch() async {
      for (var i = 0; i < 20; i++) {
        final road = tester.getRect(find.byType(DriverSign));
        final truck = tester.getRect(find.byType(CattleTruck));
        expect(truck.left, greaterThanOrEqualTo(road.left));
        expect(truck.right, lessThanOrEqualTo(road.right));
        await tester.pump(const Duration(milliseconds: 50));
      }
    }

    await tester.pumpWidget(build());
    await watch();
    sign.currentState!.reverseOut();
    await watch();
    await tester.pumpWidget(build(leaving: true));
    await watch();
  });

  testWidgets('um toque pula a travessia', (tester) async {
    final services = await enter(tester, FakeApi(['TRAN']));
    await tester.pump(DriverSign.departure);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tapAt(const Offset(200, 300));
    await tester.pump();
    expect(find.byType(TruckCrossing), findsNothing);
    services.sync.stop();
  });

  testWidgets('com as animações desligadas entra direto', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    final services = await enter(tester, FakeApi(['TRAN']));
    expect(find.byType(TruckCrossing), findsNothing);
    expect(find.byType(DriverHomeScreen), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('código de quem trabalha na fazenda entra do jeito de sempre', (
    tester,
  ) async {
    final services = await enter(tester, FakeApi(['OPER']));
    await tester.pumpAndSettle();
    expect(find.byType(TruckCrossing), findsNothing);
    expect(find.byType(DriverHomeScreen), findsNothing);
    expect(find.byType(OnboardingScreen), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('motorista pela porta comum também chega na viagem', (
    tester,
  ) async {
    final services = await enter(tester, FakeApi(['TRAN']), byTruck: false);
    await tester.pumpAndSettle();
    expect(find.byType(TruckCrossing), findsNothing);
    expect(find.byType(OnboardingScreen), findsOneWidget);
    services.sync.stop();
  });
}
