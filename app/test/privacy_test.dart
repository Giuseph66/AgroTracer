import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/settings/privacy_screen.dart';
import 'package:traceagro_app/features/settings/settings_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  for (final style in UiStyle.values) {
    testWidgets('Ajustes abre o termo e o aceite não trava (${style.name})', (
      tester,
    ) async {
      phone(tester);
      // A API de teste não tem a rota: é o mesmo que estar sem internet.
      final services = await appServices(FakeApi(['OPER']), style: style);
      addTearDown(services.dispose);
      await tester.pumpWidget(
        appWith(services, const Scaffold(body: SettingsScreen())),
      );
      await tester.pumpAndSettle();

      await tap(tester, _key('settings-privacy'));
      expect(find.byType(PrivacyScreen), findsOneWidget);
      expect(find.text('O que fica guardado'), findsOneWidget);

      await tester.scrollUntilVisible(
        _key('terms-accept'),
        400,
        scrollable: find.byType(Scrollable).last,
      );
      await tap(tester, _key('terms-accept'));
      expect(find.text('Você já marcou que leu.'), findsOneWidget);
      expect(tester.takeException(), isNull);
      final prefs = await SharedPreferences.getInstance();
      expect(
        prefs.getKeys().where((key) => key.startsWith('traceagro.terms.')),
        hasLength(1),
      );
      services.sync.stop();
    });
  }
}
