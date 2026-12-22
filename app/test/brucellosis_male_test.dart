import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/vaccination/vaccination_screen.dart';

import 'support/fake_api.dart' show tap;
import 'support/test_session.dart';

/// Vacina de brucelose em macho é barrada no aparelho, por qualquer caminho da
/// tela de vacinar.
const _products = [
  {'code': 'B19', 'name': 'Brucelose B19', 'target': 'BRUCELLOSIS'},
  {'code': 'IVM', 'name': 'Ivermectina'},
];

Future<AppServices> _open(WidgetTester tester, {String? presetTag}) async {
  tester.view.physicalSize = const Size(412, 1400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final services = await signedInServices(['TECN'], style: UiStyle.guided);
  addTearDown(services.dispose);
  await seedHerd(
    services,
    animals: [
      testAnimal('11', paddockId: 'p1'),
      testAnimal('22', sex: 'M', paddockId: 'p1'),
    ],
    paddocks: [
      {'id': 'p1', 'name': 'Várzea'},
    ],
    vetProducts: _products,
  );
  await tester.pumpWidget(
    appWith(
      services,
      VaccinationScreen(
        animal: presetTag == null
            ? null
            : services.herd.byId('animal-$presetTag'),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return services;
}

Finder _key(String key) => find.byKey(ValueKey(key));
final _next = _key('guided-next');

bool _enabled(WidgetTester tester) =>
    tester.widget<ButtonStyleButton>(_next).onPressed != null;

Future<void> _type(WidgetTester tester, String text) async {
  for (final key in text.split('')) {
    await tap(tester, _key('pad-$key'));
  }
}

Future<void> _finish(WidgetTester tester) async {
  await _type(tester, '2');
  await tap(tester, _next);
  await tap(tester, _key('vac-route-SC'));
  await tap(tester, _next);
  await tap(tester, _next);
}

List<String?> _vaccinated(AppServices services) => [
  for (final e in services.outbox.entries) e.envelope.animalId,
];

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  testWidgets('um a um: o macho é recusado', (tester) async {
    final services = await _open(tester);
    await tap(tester, _key('vac-product-B19'));
    await tap(tester, _next);
    await tap(tester, _key('vac-mode-several'));
    await _type(tester, '22');
    await tap(tester, _key('animal-row-animal-22'));
    expect(
      find.text('Brinco 22 é macho. Macho não toma vacina de brucelose.'),
      findsOneWidget,
    );
    expect(_enabled(tester), isFalse);
  });

  testWidgets('pasto inteiro: só as fêmeas entram', (tester) async {
    final services = await _open(tester);
    await tap(tester, _key('vac-product-B19'));
    await tap(tester, _next);
    await tap(tester, _key('vac-mode-paddock'));
    await tap(tester, _key('vac-paddock-p1'));
    expect(find.textContaining('1 macho ficou de fora'), findsOneWidget);
    await tap(tester, _next);
    await _finish(tester);
    expect(_vaccinated(services), ['animal-11']);
  });

  testWidgets('trocar para brucelose depois de escolher tira o macho', (
    tester,
  ) async {
    final services = await _open(tester);
    await tap(tester, _key('vac-product-IVM'));
    await tap(tester, _next);
    await tap(tester, _key('vac-mode-paddock'));
    await tap(tester, _key('vac-paddock-p1'));
    await tap(tester, _key('guided-back'));
    await tap(tester, _key('vac-product-B19'));
    await tap(tester, _next);
    await tap(tester, _next);
    await _finish(tester);
    expect(_vaccinated(services), ['animal-11']);
  });

  testWidgets('vindo da ficha de um macho, não passa do produto', (
    tester,
  ) async {
    final services = await _open(tester, presetTag: '22');
    await tap(tester, _key('vac-product-B19'));
    expect(_enabled(tester), isFalse);
    expect(find.text(maleBrucellosis), findsOneWidget);
    await tap(tester, _key('vac-product-IVM'));
    expect(_enabled(tester), isTrue);
    expect(services.outbox.entries, isEmpty);
  });
}
