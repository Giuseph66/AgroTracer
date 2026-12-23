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

/// Os blocos do Início, na ordem.
List<String> _home() => [
  for (final e
      in find
          .byWidgetPredicate(
            (w) => '${w.key}'.contains('home-action-'),
            skipOffstage: false,
          )
          .evaluate())
    '${e.widget.key}',
];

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

  testWidgets('trocar de modo e voltar ao Automático refaz o Início na hora', (
    tester,
  ) async {
    phone(tester, const Size(412, 4000));
    final services = await signedInServices(['PROD']);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    final before = _home();

    await tap(tester, find.text('Ajustes'));
    await tap(tester, find.text('Operador'));
    expect(services.ui.effective, UiProfile.operator);
    expect(_home(), isNot(before));
    await tap(tester, find.text('Automático'));
    await tap(tester, _key('style-keep'));
    expect(_home(), before);
    expect(services.ui.style, UiStyle.standard);
  });

  testWidgets('Automático oferece voltar ao estilo de antes', (tester) async {
    phone(tester, const Size(412, 4000));
    final services = await signedInServices(['OPER'], style: UiStyle.cards);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    await tap(tester, find.text('Ajustes'));
    await tap(tester, find.text('Campo'));
    await tap(tester, find.text('Automático'));
    expect(find.text('Voltar ao estilo Passo a passo?'), findsOneWidget);
    await tap(tester, _key('style-first'));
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
