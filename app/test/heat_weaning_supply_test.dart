import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/outbox.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/brete/animal_note_screen.dart';
import 'package:traceagro_app/features/field/field_screens.dart';
import 'package:traceagro_app/features/field/weaning_screen.dart';

import 'support/fake_api.dart' show phone, tap;
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

Future<void> _type(WidgetTester tester, String text) async {
  for (final key in text.split('')) {
    await tap(tester, _key('pad-$key'));
  }
}

Future<void> _next(WidgetTester tester) => tap(tester, _key('guided-next'));

Map<String, Object?> _calf(String tag, {String? paddockId}) => {
  ...testAnimal(tag, sex: 'M', paddockId: paddockId),
  'ageMonths': 8,
};

final _paddocks = [
  {'id': 'p1', 'name': 'Pasto do Curral'},
  {'id': 'p2', 'name': 'Pasto da Represa'},
];

Future<AppServices> _open(
  WidgetTester tester,
  Widget screen, {
  List<Map<String, Object?>> animals = const [],
  List<String> roles = const ['OPER'],
  UiStyle style = UiStyle.guided,
  Size size = const Size(412, 915),
  TextScaler? textScaler,
  AppServices? services,
}) async {
  phone(tester, size);
  if (services == null) {
    services = await signedInServices(roles, style: style);
    addTearDown(services.dispose);
    await seedHerd(services, animals: animals, paddocks: _paddocks);
  }
  await tester.pumpWidget(const SizedBox());
  await tester.pumpWidget(appWith(services, screen, textScaler: textScaler));
  await tester.pumpAndSettle();
  return services;
}

List<OutboxEntry> _sent(AppServices services) =>
    services.outbox.entries.toList()..sort(
      (a, b) => a.envelope.deviceSequence.compareTo(b.envelope.deviceSequence),
    );

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  testWidgets('cio: só fêmea, sinal em figura e hora de agora', (tester) async {
    final services = await _open(
      tester,
      const AnimalNoteScreen(AnimalNote.heat),
      animals: [
        testAnimal('12'),
        testAnimal('90', sex: 'M'),
      ],
    );
    await _type(tester, '90');
    expect(_key('animal-row-animal-90'), findsNothing);
    await tap(tester, _key('pad-erase'));
    await tap(tester, _key('pad-erase'));
    await _type(tester, '12');
    await tap(tester, _key('animal-row-animal-12'));
    await tap(tester, _key('note-heat-STANDING'));
    await _next(tester);
    await tap(tester, _key('heat-now'));
    await _next(tester);
    expect(find.text('Agora. Deixa montar'), findsOneWidget);
    await _next(tester);
    final event = services.outbox.entries.single;
    expect(event.kind, EventKind.heatObserved);
    expect(event.envelope.animalId, 'animal-12');
    expect(event.envelope.payload, {'sign': 'STANDING'});
  });

  testWidgets('cio sem sinal, visto mais cedo: a hora nunca é no futuro', (
    tester,
  ) async {
    final services = await _open(
      tester,
      const AnimalNoteScreen(AnimalNote.heat),
      animals: [testAnimal('12')],
    );
    await _type(tester, '12');
    await tap(tester, _key('animal-row-animal-12'));
    await _next(tester);
    await tap(tester, _key('heat-earlier'));
    final now = DateTime.now();
    // Uma hora que hoje ainda não chegou vale como ontem.
    final hour = (now.hour + 1) % 24;
    await _type(tester, '$hour');
    await _next(tester);
    await _next(tester);
    final event = services.outbox.entries.single.envelope;
    expect(event.payload, isEmpty);
    final at = event.occurredAt.toLocal();
    expect(at.hour, hour);
    expect(at.isAfter(now), isFalse);
    expect(now.difference(at).inHours, lessThan(24));
  });

  testWidgets('desmame: dois bezerros, pasto novo e um peso', (tester) async {
    final services = await _open(
      tester,
      const WeaningScreen(),
      animals: [
        _calf('31', paddockId: 'p1'),
        // Já está no pasto de destino: não muda de novo.
        _calf('32', paddockId: 'p2'),
        testAnimal('99'),
      ],
    );
    await _type(tester, '99');
    expect(find.text('Brinco 99 já é animal criado.'), findsOneWidget);
    for (var i = 0; i < 2; i++) {
      await tap(tester, _key('pad-erase'));
    }
    for (final tag in ['31', '32']) {
      await _type(tester, tag);
      await tap(tester, _key('animal-row-animal-$tag'));
    }
    await _next(tester);
    await tap(tester, _key('wean-paddock-p2'));
    await _next(tester);
    await tap(tester, _key('wean-weight-animal-31'));
    await _type(tester, '210');
    await tap(tester, _key('wean-weight-ok'));
    await _next(tester);
    await _next(tester);

    expect(
      [
        for (final e in _sent(services))
          (e.kind, e.envelope.animalId, e.envelope.payload['weightKg']),
      ],
      [
        (EventKind.weaning, 'animal-31', null),
        (EventKind.paddockChange, 'animal-31', null),
        (EventKind.weighing, 'animal-31', 210.0),
        (EventKind.weaning, 'animal-32', null),
      ],
    );
    expect(_sent(services).first.envelope.payload, isEmpty);

    // Ainda na fila, já não deixa desmamar de novo.
    await _open(tester, const WeaningScreen(), services: services);
    await _type(tester, '31');
    expect(find.text('Brinco 31 já foi desmamado.'), findsOneWidget);
  });

  testWidgets('quem não pesa (veterinário) desmama sem o passo do peso', (
    tester,
  ) async {
    final services = await _open(
      tester,
      const WeaningScreen(),
      animals: [_calf('31')],
      roles: ['VETE'],
    );
    await _type(tester, '31');
    await tap(tester, _key('animal-row-animal-31'));
    await _next(tester);
    expect(find.text('Quanto pesam?'), findsNothing);
    expect(find.text('Está certo?'), findsOneWidget);
    await _next(tester);
    expect(services.outbox.entries.single.kind, EventKind.weaning);
  });

  testWidgets('sal no cocho: pasto, produto e sacos', (tester) async {
    final services = await _open(tester, const SupplyScreen());
    await tap(tester, _key('field-paddock-p1'));
    await _next(tester);
    await tap(tester, _key('supply-SALT'));
    await _next(tester);
    await _type(tester, '3');
    await _next(tester);
    await _next(tester);
    final event = services.outbox.entries.single;
    expect(event.kind, EventKind.supplyPlaced);
    expect(event.envelope.subjectType, 'PADDOCK');
    expect(event.envelope.payload, {
      'paddockId': 'p1',
      'product': 'SALT',
      'sacks': 3,
    });
  });

  for (final style in UiStyle.values) {
    testWidgets('cabem em 360×640 com letra grande (${style.name})', (
      tester,
    ) async {
      for (final screen in <Widget>[
        const AnimalNoteScreen(AnimalNote.heat),
        const WeaningScreen(),
        const SupplyScreen(),
      ]) {
        await _open(
          tester,
          screen,
          animals: [testAnimal('12'), _calf('31')],
          style: style,
          size: const Size(360, 640),
          textScaler: const TextScaler.linear(1.5),
        );
        expect(tester.takeException(), isNull);
      }
      // As figuras do cio e o passo da hora também.
      await _open(
        tester,
        const AnimalNoteScreen(AnimalNote.heat),
        animals: [testAnimal('12')],
        style: style,
        size: const Size(360, 640),
        textScaler: const TextScaler.linear(1.5),
      );
      await _type(tester, '12');
      await tap(tester, _key('animal-row-animal-12'));
      await tap(tester, _key('note-heat-MOUNTING'));
      await _next(tester);
      await tap(tester, _key('heat-earlier'));
      await _type(tester, '6');
      await _next(tester);
      expect(tester.takeException(), isNull);
    });

    testWidgets('todos os passos do desmame e do cocho (${style.name})', (
      tester,
    ) async {
      Future<void> ok() async => expect(tester.takeException(), isNull);
      final services = await _open(
        tester,
        const WeaningScreen(),
        animals: [_calf('31', paddockId: 'p1')],
        style: style,
        size: const Size(360, 640),
        textScaler: const TextScaler.linear(1.5),
      );
      await _type(tester, '31');
      await tap(tester, _key('animal-row-animal-31'));
      await ok();
      await _next(tester);
      await tap(tester, _key('wean-paddock-p2'));
      await ok();
      await _next(tester);
      await tap(tester, _key('wean-weight-animal-31'));
      await _type(tester, '210');
      await ok();
      await tap(tester, _key('wean-weight-ok'));
      await ok();
      await _next(tester);
      await ok();
      await _next(tester);
      await ok();

      await _open(
        tester,
        const SupplyScreen(),
        services: services,
        size: const Size(360, 640),
        textScaler: const TextScaler.linear(1.5),
      );
      await tap(tester, _key('field-paddock-p1'));
      await _next(tester);
      await tap(tester, _key('supply-OTHER'));
      await ok();
      await _next(tester);
      await _type(tester, '12');
      await ok();
      await _next(tester);
      await ok();
      await _next(tester);
      await ok();
    });
  }
}
