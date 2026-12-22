import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/areas/areas_screen.dart';
import 'package:traceagro_app/features/areas/move_screen.dart';

import 'support/test_session.dart';

Map<String, Object?> pasto(String id, String name, {int alerts = 0}) => {
  'id': id,
  'name': name,
  'areaHa': 10,
  'animalCount': 0,
  'alertCount': alerts,
  'boundary': <Object>[],
};

Future<AppServices> farm([List<String> roles = const ['OPER']]) async {
  final services = await signedInServices(roles, style: UiStyle.guided);
  await seedHerd(
    services,
    animals: [
      testAnimal('4088', paddockId: 'a'),
      testAnimal('4127', paddockId: 'a'),
      testAnimal('4201', paddockId: 'b'),
      testAnimal('4300', paddockId: 'a', status: 'dead'),
    ],
    paddocks: [pasto('a', 'Recria 12'), pasto('b', 'Engorda 03', alerts: 1)],
  );
  return services;
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  // Pelo alto do alvo: com letra 1,5 um cartão pode ser maior que a área que
  // rola, e o centro dele ficaria sob o rodapé.
  await tester.tapAt(tester.getTopLeft(finder) + const Offset(24, 24));
  await tester.pumpAndSettle();
}

Finder key(String value) => find.byKey(ValueKey(value));

void phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(360, 740);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('todos de um pasto: um registro por animal, mesmo lote', (
    tester,
  ) async {
    final services = await farm();
    await tester.pumpWidget(appWith(services, const MoveScreen()));

    await tap(tester, key('move-to-b'));
    await tap(tester, key('guided-next'));
    await tap(tester, key('move-who-paddock'));
    expect(key('move-from-b'), findsNothing);
    await tap(tester, key('move-from-a'));
    await tap(tester, key('guided-next'));
    expect(tester.widget<Text>(key('move-count')).data, '2');
    // Um quadro depois de gravar, a conferência ainda está saindo da tela.
    await tester.ensureVisible(key('guided-next'));
    await tester.tap(key('guided-next'));
    await tester.pump();
    expect(find.text('Nenhum animal para mover.'), findsNothing);
    expect(
      tester.widget<Text>(find.byKey(const ValueKey('move-count'))).data,
      '2',
    );
    await tester.pumpAndSettle();

    final entries = services.outbox.entries;
    expect(entries, hasLength(2));
    final batch = entries.first.envelope.payload['batchId'];
    expect(batch, isNotNull);
    for (final e in entries) {
      expect(e.envelope.payload, {'paddockId': 'b', 'batchId': batch});
      expect(services.herd.byId(e.envelope.subjectId)!.paddockId, 'b');
    }
    expect(entries.map((e) => e.envelope.subjectId).toSet(), {
      'animal-4088',
      'animal-4127',
    });
    expect(find.text('Mudar outros'), findsOneWidget);
  });

  testWidgets('quem já está no destino não entra', (tester) async {
    final services = await farm();
    await tester.pumpWidget(appWith(services, const MoveScreen()));

    await tap(tester, key('move-to-b'));
    await tap(tester, key('guided-next'));
    await tap(tester, key('move-who-many'));
    for (final digit in '4201'.split('')) {
      await tap(tester, find.text(digit).last);
    }
    await tap(tester, key('animal-row-animal-4201'));

    expect(find.text('O brinco 4201 já está em Engorda 03.'), findsOneWidget);
    expect(tester.widget<FilledButton>(key('guided-next')).onPressed, isNull);
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('papel sem permissão não recebe o mover', (tester) async {
    final services = await farm(['AUDI']);
    await tester.pumpWidget(
      appWith(services, const AreasScreen(startInList: true)),
    );
    await tester.pumpAndSettle();
    expect(key('areas-move'), findsNothing);

    await tester.pumpWidget(appWith(services, const MoveScreen()));
    await tester.pumpAndSettle();
    expect(key('move-to-b'), findsNothing);
  });

  testWidgets('lista de pastos manda desenhar no site', (tester) async {
    phone(tester);
    final services = await farm();
    await tester.pumpWidget(
      appWith(
        services,
        const AreasScreen(startInList: true),
        textScaler: const TextScaler.linear(1.5),
      ),
    );
    await tester.pumpAndSettle();

    expect(key('areas-move'), findsOneWidget);
    // A lista precisa sobrar na tela, não só o cabeçalho e o botão.
    expect(tester.getSize(find.byType(ListView)).height, greaterThan(300));
    expect(find.textContaining('Desenhar'), findsNothing);
    await tester.scrollUntilVisible(
      find.text('Para criar ou mudar divisa, use o site.'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('cabe em 360x740 com letra 1,5', (tester) async {
    phone(tester);
    final services = await farm();
    final animal = services.herd.byId('animal-4088');
    await tester.pumpWidget(
      appWith(
        services,
        MoveScreen(animal: animal),
        textScaler: const TextScaler.linear(1.5),
      ),
    );
    await tap(tester, key('move-to-b'));
    await tap(tester, key('guided-next'));
    expect(tester.takeException(), isNull);
    await tap(tester, key('guided-next'));
    expect(tester.takeException(), isNull);
    expect(services.outbox.entries.single.envelope.payload['paddockId'], 'b');

    await tap(tester, key('guided-done-again'));
    await tap(tester, key('move-to-b'));
    await tap(tester, key('guided-next'));
    expect(tester.takeException(), isNull);
    await tap(tester, key('move-who-many'));
    expect(tester.takeException(), isNull);
  });
}
