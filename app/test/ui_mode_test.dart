import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/ui_profile/ui_preferences.dart';
import 'package:traceagro_app/core/ui_profile/ui_profile.dart';
import 'package:traceagro_app/core/ui_profile/ui_profile_resolver.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  test('o modo automático de cada papel está entre os que ele pode usar', () {
    for (final role in rolePermissions.keys) {
      expect(allowedUiProfiles([role]), contains(defaultUiProfileFor([role])));
    }
    expect(allowedUiProfiles(['OPER']), {UiProfile.field, UiProfile.operator});
    expect(allowedUiProfiles(['OPER', 'PROD']), UiProfile.values.toSet());
  });

  test('escolha antiga que o papel não comporta não vale', () async {
    SharedPreferences.setMockInitialValues({
      'traceagro.ui.profile.actor-1': 'management',
    });
    final ui = UiPreferences(await signedInSession(['OPER']));
    await ui.init();
    expect(ui.isAutomatic, isTrue);
    expect(ui.effective, UiProfile.operator);
    await ui.setPreference(UiProfile.technical);
    expect(ui.effective, UiProfile.operator);
    ui.dispose();
  });

  testWidgets('trocar de modo pede confirmação e abre o Início novo', (
    tester,
  ) async {
    phone(tester, const Size(412, 4000));
    final services = await signedInServices(['PROD']);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();

    await tap(tester, find.text('Ajustes'));
    await tap(tester, find.text('Operador'));
    expect(find.text('Vamos trocar a sua interface?'), findsOneWidget);
    await tap(tester, _key('switch-cancel'));
    expect(services.ui.isAutomatic, isTrue);
    expect(services.ui.style, UiStyle.standard);

    await tap(tester, find.text('Operador'));
    await tester.tap(_key('switch-confirm'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(_key('switching-interface'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(_key('switching-interface'), findsNothing);
    expect(services.ui.effective, UiProfile.operator);
    expect(services.ui.style, UiStyle.guided);
    // De volta ao Início, já no Passo a passo.
    expect(_key('guided-more'), findsOneWidget);
  });

  testWidgets('do Passo a passo, "Gestão" muda a tela e volta ao Início', (
    tester,
  ) async {
    phone(tester, const Size(412, 4000));
    final services = await signedInServices(['PROD'], style: UiStyle.guided);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    await tap(tester, _key('guided-more'));
    await tap(tester, _key('more-action-settings'));
    await tap(tester, _key('settings-more'));
    await tap(tester, find.text('Gestão'));
    await tap(tester, _key('switch-confirm'));

    expect(services.ui.effective, UiProfile.management);
    expect(services.ui.style, UiStyle.standard);
    expect(find.text('Estilo da tela'.toUpperCase()), findsNothing);
    expect(find.byType(BottomAppBar), findsOneWidget);
    expect(tester.takeException(), isNull);

    // Reaberto, continua como a pessoa deixou.
    final again = UiPreferences(services.auth);
    await again.init();
    expect(again.effective, UiProfile.management);
    expect(again.style, UiStyle.standard);
    again.dispose();
  });

  testWidgets('Automático volta ao estilo inicial', (tester) async {
    phone(tester, const Size(412, 4000));
    final services = await signedInServices(['OPER'], style: UiStyle.cards);
    addTearDown(services.dispose);
    await services.ui.setPreference(UiProfile.field);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    await tap(tester, find.text('Ajustes'));
    await tap(tester, find.text('Automático'));
    await tap(tester, _key('switch-confirm'));
    expect(services.ui.style, UiStyle.guided);
    expect(services.ui.isAutomatic, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('modo fixado pelo administrador vale com o app aberto, sem '
      'internet depois, e tira a escolha', (tester) async {
    phone(tester, const Size(412, 4000));
    final api = FakeApi(['OPER']);
    final services = await appServices(api, style: UiStyle.standard);
    addTearDown(services.dispose);
    await services.ui.setPreference(UiProfile.operator);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();

    api.uiMode = 'field';
    await tester.pump(const Duration(seconds: 9));
    await tester.pumpAndSettle();
    expect(services.ui.effective, UiProfile.field);
    await tap(tester, find.text('Ajustes'));
    expect(
      find.text('Escolhido por quem administra a fazenda.'),
      findsOneWidget,
    );
    expect(find.text('Automático'), findsNothing);
    expect(find.text('Operador'), findsNothing);

    // Reabrir sem internet mantém o modo fixado.
    api.offline = true;
    final again = AuthSession(
      baseUrl: 'https://base.traceagro.test',
      client: api.client,
    );
    await again.restore();
    final ui = UiPreferences(again);
    await ui.init();
    expect(ui.effective, UiProfile.field);
    ui.dispose();

    // Liberado: volta a escolha que a pessoa tinha feito.
    api
      ..offline = false
      ..uiMode = null;
    await tester.pump(const Duration(seconds: 9));
    await tester.pumpAndSettle();
    expect(services.ui.locked, isNull);
    expect(services.ui.effective, UiProfile.operator);
    services.sync.stop();
  });
}
