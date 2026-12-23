import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/brete_alerts.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/brete/animal_note_screen.dart';
import 'package:traceagro_app/features/brete/sort_screen.dart';
import 'package:traceagro_app/features/pass/brucellosis_screen.dart';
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
    expect(find.text('076 0000 0012 3456'), findsOneWidget);
    expect(find.text('076 9999 9912 3456'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tap(tester, _key('animal-row-b'));
    expect(find.text('Quanto pesou?'), findsOneWidget);
  });

  testWidgets('nota do corpo: toca no desenho e grava a nota', (tester) async {
    final services = await _open(
      tester,
      const AnimalNoteScreen(AnimalNote.bodyScore),
      animals: [testAnimal('12')],
    );
    await _type(tester, '12');
    await tap(tester, _key('animal-row-animal-12'));
    await tap(tester, _key('note-score-2'));
    await tap(tester, _key('guided-next'));
    await tap(tester, _key('guided-next'));
    final event = services.outbox.entries.single;
    expect(event.kind, EventKind.bodyScore);
    expect(event.envelope.payload, {'score': 2});
    await tap(tester, _key('guided-done-again'));
    expect(find.text('Qual animal?'), findsOneWidget);
  });

  testWidgets('toque: só em fêmea, grava prenha', (tester) async {
    final services = await _open(
      tester,
      const AnimalNoteScreen(AnimalNote.pregnancy),
      animals: [testAnimal('12'), testAnimal('13', sex: 'M')],
    );
    await _type(tester, '13');
    expect(_key('animal-row-animal-13'), findsNothing);
    await tap(tester, _key('pad-erase'));
    await _type(tester, '2');
    await tap(tester, _key('animal-row-animal-12'));
    await tap(tester, _key('note-pregnancy-PREGNANT'));
    await tap(tester, _key('guided-next'));
    await tap(tester, _key('guided-next'));
    final event = services.outbox.entries.single;
    expect(event.kind, EventKind.pregnancyCheck);
    expect(event.envelope.payload, {'result': 'PREGNANT'});
  });

  testWidgets('cobertura: vaca e touro do rebanho', (tester) async {
    final services = await _open(
      tester,
      const AnimalNoteScreen(AnimalNote.breeding),
      animals: [testAnimal('12'), testAnimal('90', sex: 'M')],
    );
    await _type(tester, '12');
    await tap(tester, _key('animal-row-animal-12'));
    await _type(tester, '90');
    await tap(tester, _key('animal-row-animal-90'));
    expect(find.text('Touro 90'), findsOneWidget);
    await tap(tester, _key('guided-next'));
    await tap(tester, _key('guided-next'));
    final event = services.outbox.entries.single;
    expect(event.kind, EventKind.breeding);
    expect(event.envelope.animalId, 'animal-12');
    expect(event.envelope.payload, {'sireAnimalId': 'animal-90'});
  });

  testWidgets('brucelose: as sem brinco numa linha, com a quantidade', (
    tester,
  ) async {
    final born = DateTime.now().subtract(const Duration(days: 150));
    final birthDate = born.toIso8601String().substring(0, 10);
    await _open(
      tester,
      const BrucellosisScreen(),
      animals: [
        {...testAnimal('12'), 'birthDate': birthDate},
        {...testAnimal('—', id: 'a'), 'birthDate': birthDate},
        {...testAnimal('—', id: 'b'), 'birthDate': birthDate},
        {...testAnimal('—', id: 'c'), 'ageMonths': null},
      ],
    );
    expect(find.text('Sem brinco: 2'), findsOneWidget);
    expect(_key('bruc-due-a'), findsNothing);
    expect(find.text('Sem data de nascimento (1)'), findsOneWidget);
    expect(find.text('Sem brinco: 1'), findsOneWidget);
  });

  testWidgets('apartar por peso: seta, sem peso é "não sei" e só grava o pasto '
      'confirmado', (tester) async {
    final services = await _open(
      tester,
      const SortScreen(),
      animals: [
        testAnimal('11', weight: 320),
        testAnimal('22', weight: 200),
        testAnimal('33'),
      ],
      paddocks: [
        {'id': 'p1', 'name': 'Pasto do fundo'},
      ],
    );
    await tap(tester, _key('sort-by-weight'));
    await tap(tester, _key('guided-next'));
    await _type(tester, '300');
    await tap(tester, _key('guided-next'));

    for (final (tag, word) in [
      ('11', 'DIREITA'),
      ('22', 'ESQUERDA'),
      ('33', 'NÃO SEI'),
    ]) {
      await _type(tester, tag);
      await tap(tester, _key('animal-row-animal-$tag'));
      expect(tester.widget<Text>(_key('sort-word')).data, word);
      await tap(tester, _key('sort-next'));
    }
    await tap(tester, _key('sort-finish'));
    expect(find.text('Sem peso anotado: 1'), findsOneWidget);
    expect(services.outbox.entries, isEmpty);

    await tap(tester, _key('sort-move-right'));
    await tap(tester, _key('sort-paddock-p1'));
    await tap(tester, _key('guided-next'));
    await tap(tester, _key('guided-next'));
    final event = services.outbox.entries.single;
    expect(event.kind, EventKind.paddockChange);
    expect(event.envelope.animalId, 'animal-11');
  });
}
