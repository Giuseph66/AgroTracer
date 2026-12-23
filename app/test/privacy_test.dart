import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/settings/settings_screen.dart';
import 'package:traceagro_app/features/terms/terms_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

const _home = Scaffold(body: Text('dentro'));

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  for (final style in UiStyle.values) {
    testWidgets('os termos aparecem uma vez, mesmo offline (${style.name})', (
      tester,
    ) async {
      phone(tester);
      final api = FakeApi(['OPER'])..termsAccepted = false;
      final services = await appServices(api, style: style);
      addTearDown(services.dispose);
      await tester.pumpWidget(appWith(services, const TermsGate(child: _home)));
      await tester.pumpAndSettle();
      expect(find.text('Antes de começar'), findsOneWidget);
      expect(find.text('dentro'), findsNothing);

      api.offline = true;
      await tap(tester, _key('terms-agree'));
      expect(find.text('dentro'), findsOneWidget);

      // Abrir de novo não pergunta.
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(appWith(services, const TermsGate(child: _home)));
      await tester.pumpAndSettle();
      expect(find.text('dentro'), findsOneWidget);

      // A rede volta e o aceite guardado sobe.
      final prefs = await SharedPreferences.getInstance();
      final key = prefs.getKeys().singleWhere(
        (key) => key.startsWith('traceagro.terms.'),
      );
      expect(prefs.getString(key), isNot(endsWith('|sent')));
      api.offline = false;
      await services.sync.ping();
      await tester.pumpAndSettle();
      expect(prefs.getString(key), endsWith('|sent'));
      services.sync.stop();
    });
  }

  testWidgets('Ajustes abre o texto inteiro', (tester) async {
    phone(tester);
    final services = await appServices(FakeApi(['OPER']));
    addTearDown(services.dispose);
    await tester.pumpWidget(
      appWith(services, const Scaffold(body: SettingsScreen())),
    );
    await tester.pumpAndSettle();
    await tap(tester, _key('settings-privacy'));
    expect(find.byType(TermsScreen), findsOneWidget);
    expect(find.text('Termos de uso'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
