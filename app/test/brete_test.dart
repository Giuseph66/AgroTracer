import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/brete_alerts.dart';
import 'package:traceagro_app/features/weighing/weighing_screen.dart';

import 'support/fake_api.dart' show phone, tap;
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

Future<void> _type(WidgetTester tester, String text) async {
  for (final key in text.split('')) {
    await tap(tester, _key('pad-$key'));
  }
}

Future<AppServices> _open(
  WidgetTester tester,
  Widget screen, {
  required List<Map<String, Object?>> animals,
  List<Map<String, Object?>> paddocks = const [],
  List<String> roles = const ['TECN'],
}) async {
  phone(tester, const Size(412, 915));
  final services = await signedInServices(roles, style: UiStyle.guided);
  addTearDown(services.dispose);
  await seedHerd(services, animals: animals, paddocks: paddocks);
  await tester.pumpWidget(appWith(services, screen));
  await tester.pumpAndSettle();
  return services;
}

Map<String, Object?> _held(String tag, {double weight = 0}) => {
  ...testAnimal(tag, weight: weight),
  'withdrawalUntil': DateTime.now()
      .add(const Duration(days: 10))
      .toIso8601String(),
};

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  test('engordou, emagreceu, igual e sem peso anterior', () {
    expect(weightTrend(210, 198), 'Engordou 12 kg');
    expect(weightTrend(198.6, 198), 'Engordou 0,6 kg');
    expect(weightTrend(190, 198), 'Emagreceu 8 kg');
    expect(weightTrend(198, 198), 'Mesmo peso');
    expect(weightTrend(198, 0), isNull);
  });

  testWidgets('pesar em carência avisa em vermelho e grava assim mesmo', (
    tester,
  ) async {
    final services = await _open(
      tester,
      const WeighingScreen(),
      animals: [_held('4201', weight: 198)],
    );
    await _type(tester, '4201');
    await tap(tester, _key('animal-row-animal-4201'));
    expect(_key('withdrawal-alert'), findsOneWidget);
    await _type(tester, '210');
    await tap(tester, _key('guided-next'));
    await tap(tester, _key('guided-next'));

    expect(services.outbox.entries, hasLength(1));
    expect(find.text('CARÊNCIA'), findsOneWidget);
    expect(find.text('Engordou 12 kg'), findsOneWidget);
  });

  testWidgets('os 6 últimos do oficial: dois achados mostram a escolha', (
    tester,
  ) async {
    await _open(
      tester,
      const WeighingScreen(),
      animals: [
        {...testAnimal('—', id: 'a'), 'officialAnimalId': '076 000000123456'},
        {...testAnimal('77', id: 'b'), 'officialAnimalId': '076 999999123456'},
        {...testAnimal('88', id: 'c'), 'officialAnimalId': '076 000000654321'},
      ],
    );
    await _type(tester, '123456');
    expect(find.text('2 animais. Toque no certo.'), findsOneWidget);
    expect(_key('animal-row-a'), findsOneWidget);
    expect(_key('animal-row-b'), findsOneWidget);
    expect(_key('animal-row-c'), findsNothing);
    expect(tester.takeException(), isNull);
    await tap(tester, _key('animal-row-b'));
    expect(find.text('Quanto pesou?'), findsOneWidget);
  });
}
