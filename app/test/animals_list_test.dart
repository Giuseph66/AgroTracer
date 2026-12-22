import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/animal_finder.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/alerts/alerts_screen.dart';
import 'package:traceagro_app/features/animal/animal_screen.dart';
import 'package:traceagro_app/features/animals/animals_screen.dart';

import 'support/test_session.dart';

Map<String, Object?> _medicated(String tag, {String status = 'active'}) => {
  ...testAnimal(tag, status: status, weight: 430),
  'withdrawalUntil': DateTime.now()
      .add(const Duration(days: 10))
      .toIso8601String(),
};

Future<AppServices> _guided(
  WidgetTester tester,
  List<Map<String, Object?>> animals, {
  List<Map<String, Object?>> shipments = const [],
  UiStyle style = UiStyle.guided,
}) async {
  final services = await signedInServices(['OPER'], style: style);
  addTearDown(services.dispose);
  if (animals.isNotEmpty) {
    await seedHerd(services, animals: animals, shipments: shipments);
  }
  return services;
}

void _view(WidgetTester tester, Size size) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

Widget _herd() => const Scaffold(body: AnimalsScreen());

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  testWidgets('filtros por figura separam quem saiu', (tester) async {
    _view(tester, const Size(412, 915));
    final services = await _guided(tester, [
      _medicated('4127'),
      testAnimal('5000', sex: 'M'),
      testAnimal('6000', status: 'dead'),
    ]);
    await tester.pumpWidget(appWith(services, _herd()));
    expect(find.text('2 animais'), findsOneWidget);
    expect(find.byTooltip('Cadastrar animal'), findsNothing);

    await _tap(tester, find.byKey(const ValueKey('herd-filter-medicine')));
    expect(find.text('1 animal'), findsOneWidget);
    await _tap(tester, find.byKey(const ValueKey('herd-filter-gone')));
    expect(find.text('1 animal'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('animal-row-animal-6000')),
      findsOneWidget,
    );
  });

  testWidgets('procurar brinco leva à ficha', (tester) async {
    _view(tester, const Size(412, 915));
    final services = await _guided(tester, [testAnimal('4127')]);
    await tester.pumpWidget(appWith(services, _herd()));
    await _tap(tester, find.text('Procurar brinco'));
    for (final digit in '4127'.split('')) {
      await _tap(
        tester,
        find.descendant(
          of: find.byType(AnimalFinder),
          matching: find.widgetWithText(InkWell, digit),
        ),
      );
    }
    await _tap(tester, find.byKey(const ValueKey('animal-row-animal-4127')));
    expect(find.byType(AnimalScreen), findsOneWidget);
  });

  testWidgets('lista grande é preguiçosa', (tester) async {
    _view(tester, const Size(412, 915));
    final services = await _guided(tester, [
      for (var i = 0; i < 300; i++) testAnimal('${1000 + i}'),
    ]);
    await tester.pumpWidget(appWith(services, _herd()));
    expect(tester.widgetList(find.byType(AnimalRow)).length, lessThan(20));
  });

  testWidgets('sem rebanho baixado não diz que está vazio nem tudo certo', (
    tester,
  ) async {
    _view(tester, const Size(412, 915));
    final services = await _guided(tester, const []);
    await tester.pumpWidget(appWith(services, _herd()));
    expect(find.textContaining('A lista ainda não chegou'), findsOneWidget);
    await tester.pumpWidget(appWith(services, const AlertsScreen()));
    await tester.pumpAndSettle();
    expect(find.text('Tudo certo'), findsNothing);
    expect(find.text('Ainda não sei'), findsOneWidget);
  });

  testWidgets('alertas: carência antes do embarque, morto não conta', (
    tester,
  ) async {
    _view(tester, const Size(412, 915));
    final services = await _guided(
      tester,
      [
        _medicated('4127'),
        _medicated('5000'),
        _medicated('6000', status: 'dead'),
      ],
      shipments: [
        {
          'shipmentId': 's1',
          'purpose': 'VENDA',
          'status': 'DISPATCHED',
          'destinationPropertyId': 'property-1',
        },
      ],
    );
    await tester.pumpWidget(appWith(services, const AlertsScreen()));
    final medicine = find.textContaining('2 animais em remédio');
    final truck = find.textContaining('1 embarque esperando');
    expect(medicine, findsOneWidget);
    expect(
      tester.getTopLeft(medicine).dy,
      lessThan(tester.getTopLeft(truck).dy),
    );
    expect(find.text('Conferir chegada'), findsNothing);

    await _tap(tester, find.text('Ver animais'));
    expect(find.byType(WithdrawalAnimalsScreen), findsOneWidget);
    expect(find.byType(AnimalRow), findsNWidgets(2));
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('alertas: registro recusado vem primeiro e leva às pendências', (
    tester,
  ) async {
    _view(tester, const Size(412, 915));
    final services = await _guided(tester, [_medicated('4127')]);
    final entry = services.outbox.enqueue(
      kind: EventKind.weighing,
      subjectId: 'animal-4127',
      animalId: 'animal-4127',
      subjectLabel: 'Brinco 4127',
      payload: {'weightKg': 430},
    );
    services.outbox.applyVerdict(entry.eventId, state: SyncState.conflict);
    var opened = 0;
    await tester.pumpWidget(appWith(services, const Scaffold()));
    final navigator = tester.state<NavigatorState>(find.byType(Navigator));
    navigator.push(MaterialPageRoute(builder: (_) => const Scaffold()));
    navigator.push(
      MaterialPageRoute(
        builder: (_) => AlertsScreen(onOpenPending: () => opened++),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      tester.getTopLeft(find.textContaining('não foi aceito')).dy,
      lessThan(tester.getTopLeft(find.textContaining('em remédio')).dy),
    );

    await _tap(tester, find.text('Ver problema'));
    expect(opened, 1);
    expect(navigator.canPop(), isFalse);
  });

  testWidgets('alertas sem nada a resolver: tudo certo', (tester) async {
    _view(tester, const Size(412, 915));
    final services = await _guided(tester, [testAnimal('4127')]);
    await tester.pumpWidget(appWith(services, const AlertsScreen()));
    expect(find.text('Tudo certo'), findsOneWidget);
  });

  for (final style in UiStyle.values) {
    testWidgets('cabe em 360x740 com letra 1.5x (${style.name})', (
      tester,
    ) async {
      _view(tester, const Size(360, 740));
      final services = await _guided(tester, [
        _medicated('1'),
        _medicated('2'),
        testAnimal('3', status: 'quarantined'),
        testAnimal('4', status: 'dead'),
      ], style: style);
      for (final screen in [
        _herd(),
        const AlertsScreen(),
        const WithdrawalAnimalsScreen(),
      ]) {
        await tester.pumpWidget(
          appWith(services, screen, textScaler: const TextScaler.linear(1.5)),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final scroll = find.byType(Scrollable).first;
        await tester.drag(scroll, const Offset(0, -600));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      }
    });
  }

  // Depende de `EarTag` (core) encolher o número em vez de quebrar a linha.
  testWidgets('brinco de 4 números cabe com letra 1.5x', (tester) async {
    _view(tester, const Size(360, 740));
    final services = await _guided(tester, [testAnimal('4127')]);
    await tester.pumpWidget(
      appWith(services, _herd(), textScaler: const TextScaler.linear(1.5)),
    );
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -600));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });
}
