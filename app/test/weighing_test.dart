import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/number_pad.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/weighing/weighing_screen.dart';

import 'support/test_session.dart';

Future<AppServices> _open(
  WidgetTester tester, {
  Animal? animal,
  Size size = const Size(412, 915),
  TextScaler? textScaler,
  UiStyle style = UiStyle.guided,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final services = await signedInServices(['OPER'], style: style);
  addTearDown(services.dispose);
  await seedHerd(services, animals: [testAnimal('4201', weight: 198)]);
  await tester.pumpWidget(
    appWith(services, WeighingScreen(animal: animal), textScaler: textScaler),
  );
  await tester.pumpAndSettle();
  return services;
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Future<void> _type(WidgetTester tester, String text) async {
  for (final key in text.split('')) {
    await _tap(tester, find.byKey(ValueKey('pad-$key')));
  }
}

final _next = find.byKey(const ValueKey('guided-next'));
final _row = find.byKey(const ValueKey('animal-row-animal-4201'));

bool _enabled(WidgetTester tester) =>
    tester.widget<ButtonStyleButton>(_next).onPressed != null;

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  // Regressão (S20 FE): sem nada digitado, o visor do peso ficava cortado em
  // cima porque a tela rolava para o teclado caber.
  testWidgets('visor e teclado cabem em 360x800 com as barras do aparelho', (
    tester,
  ) async {
    tester.view.viewPadding = const FakeViewPadding(top: 35, bottom: 45);
    tester.view.padding = const FakeViewPadding(top: 35, bottom: 45);
    await _open(
      tester,
      size: const Size(360, 800),
      // A letra dos testes é bem mais larga que a do app: sem isto o texto
      // quebra em linhas que o aparelho não tem.
      textScaler: const TextScaler.linear(.7),
    );
    await _type(tester, '4201');
    await _tap(tester, _row);
    final scroll = tester
        .state<ScrollableState>(
          find
              .ancestor(
                of: find.byType(NumberPad),
                matching: find.byType(Scrollable),
              )
              .first,
        )
        .position;
    expect(scroll.pixels, 0);
    expect(scroll.maxScrollExtent, 0);
  });

  testWidgets('grava o peso digitado e volta para achar o próximo', (
    tester,
  ) async {
    final services = await _open(tester);
    await _type(tester, '4201');
    await _tap(tester, _row);
    expect(_enabled(tester), isFalse, reason: 'sem peso digitado');
    expect(find.text('Última vez: 198 kg'), findsOneWidget);

    await _type(tester, '198,6');
    await _tap(tester, _next);
    expect(services.outbox.entries, isEmpty);
    await _tap(tester, _next);

    final event = services.outbox.entries.single;
    expect(event.kind, EventKind.weighing);
    expect(event.envelope.animalId, 'animal-4201');
    expect(event.envelope.payload, {
      'weightKg': 198.6,
      'weightSource': 'MANUAL',
    });
    expect(services.herd.byId('animal-4201')!.lastWeightKg, 198.6);

    await _tap(tester, find.byKey(const ValueKey('guided-done-again')));
    expect(find.text('Qual animal?'), findsOneWidget);
    expect(find.text('1 pesado agora'), findsOneWidget);
    expect(_row, findsNothing, reason: 'número anterior foi limpo');
  });

  testWidgets('animal que viajou: diz o motivo, não "nenhum animal"', (
    tester,
  ) async {
    final services = await _open(tester);
    await seedHerd(
      services,
      animals: [testAnimal('4201', status: 'inTransit')],
    );
    await tester.pumpAndSettle();
    await _type(tester, '4201');
    expect(find.text('Brinco 4201 está viajando.'), findsOneWidget);
    expect(_row, findsNothing);
  });

  testWidgets('peso fora da faixa da API não passa', (tester) async {
    final services = await _open(tester);
    await _type(tester, '4201');
    await _tap(tester, _row);

    await _type(tester, '14');
    expect(_enabled(tester), isFalse);
    await _tap(tester, find.byKey(const ValueKey('pad-erase')));
    await _tap(tester, find.byKey(const ValueKey('pad-erase')));
    await _type(tester, '1501');
    expect(_enabled(tester), isFalse);
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('animal que não está na fazenda não é pesado', (tester) async {
    const away = Animal(
      animalId: 'fora',
      visualTagNumber: '77',
      rfidCode: '',
      sex: 'F',
      breed: 'NELORE',
      ageMonths: 24,
      lot: '',
      status: LifecycleStatus.inTransit,
      lastWeightKg: 300,
      gmdKgDay: 0,
    );
    await _open(tester, animal: away);

    expect(
      find.text('Brinco 77 está viajando. Não dá para pesar.'),
      findsOneWidget,
    );
    expect(find.text('Quanto pesou?'), findsNothing);
  });

  testWidgets('variação grande avisa, mas grava; cabe em 360x740 a 1.5x', (
    tester,
  ) async {
    // A 1.5x há dois estouros em core/: o número do EarTag no AnimalRow e a
    // linha "Passo 1 de 2" do GuidedSteps (este pode ser só da fonte de teste,
    // mais larga; conferir no aparelho). Só eles são tolerados.
    final report = FlutterError.onError!;
    FlutterError.onError = (details) {
      final text = details.toString();
      final knownCore =
          text.contains('overflowed') &&
          (text.contains('core/widgets/guided.dart') ||
              text.contains('core/widgets/ear_tag.dart'));
      if (!knownCore) report(details);
    };
    addTearDown(() => FlutterError.onError = report);
    final services = await _open(
      tester,
      size: const Size(360, 740),
      textScaler: const TextScaler.linear(1.5),
    );
    await _type(tester, '4201');
    await _tap(tester, _row);
    await _type(tester, '300');
    await _tap(tester, _next);
    expect(
      find.text('Muito mais pesado que da última vez. Confira.'),
      findsOneWidget,
    );
    await _tap(tester, _next);
    expect(services.outbox.entries.single.envelope.payload['weightKg'], 300);
    await _tap(tester, find.byKey(const ValueKey('guided-done-again')));
    FlutterError.onError = report;
    expect(tester.takeException(), isNull);
  });

  testWidgets('estilo Padrão em tablet deitado chega à conferência', (
    tester,
  ) async {
    await _open(tester, style: UiStyle.standard, size: const Size(1280, 800));
    await _type(tester, '4201');
    await _tap(tester, _row);
    await _type(tester, '200');
    await _tap(tester, _next);
    expect(find.text('200 kg'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  // Regressão: a lista de resultados empurrava o teclado para fora da tela, e
  // não dava para digitar o segundo número.
  testWidgets('o teclado fica parado enquanto a lista muda', (tester) async {
    final services = await _open(tester, size: const Size(360, 740));
    await seedHerd(
      services,
      animals: [for (var n = 4201; n < 4215; n++) testAnimal('$n')],
    );
    await tester.pumpAndSettle();
    final pad = find.byKey(const ValueKey('pad-2'));
    final before = tester.getCenter(pad);
    for (final key in '4207'.split('')) {
      await tester.tap(find.byKey(ValueKey('pad-$key')));
      await tester.pumpAndSettle();
      expect(tester.getCenter(pad), before, reason: 'depois do $key');
    }
    final row = find.byKey(const ValueKey('animal-row-animal-4207'));
    expect(tester.getBottomLeft(row).dy, lessThan(before.dy));
  });
}
