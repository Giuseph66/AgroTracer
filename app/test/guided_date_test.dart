import 'dart:ui' show Tristate;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/guided_date.dart';
import 'package:traceagro_app/features/birth/birth_screen.dart';

import 'support/fake_api.dart' show phone, tap;
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

bool _selected(WidgetTester tester, String key) =>
    tester
        .getSemantics(_key(key))
        .getSemanticsData()
        .flagsCollection
        .isSelected ==
    Tristate.isTrue;

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  final now = DateTime.now();
  final today = DateUtils.dateOnly(now);

  Future<AppServices> open(
    WidgetTester tester,
    void Function(DateTime?) done, {
    DateTime? initial,
    Size size = const Size(412, 1400),
    TextScaler? textScaler,
  }) async {
    phone(tester, size);
    final services = await signedInServices(['OPER'], style: UiStyle.guided);
    addTearDown(services.dispose);
    await tester.pumpWidget(
      appWith(
        services,
        Builder(
          builder: (context) => TextButton(
            onPressed: () async => done(
              await pickGuidedDate(
                context,
                title: 'Nascimento',
                question: 'Que dia nasceu?',
                initial: initial ?? today,
                first: DateTime(2000),
              ),
            ),
            child: const Text('Abrir'),
          ),
        ),
        textScaler: textScaler,
      ),
    );
    await tester.tap(find.text('Abrir'));
    await tester.pumpAndSettle();
    return services;
  }

  testWidgets('ano, mês e dia com um toque cada, sem seta', (tester) async {
    DateTime? picked;
    await open(tester, (date) => picked = date);
    await tap(tester, _key('date-year-${today.year - 1}'));
    await tap(tester, _key('date-month-3'));
    await tap(tester, _key('date-day-9'));
    expect(find.text('Março de ${today.year - 1}'), findsOneWidget);
    await tap(tester, _key('date-use'));
    expect(picked, DateTime(today.year - 1, 3, 9));
  });

  testWidgets('não deixa escolher dia que ainda não chegou', (tester) async {
    DateTime? picked;
    await open(tester, (date) => picked = date);
    final tomorrow = DateUtils.addDaysToDate(today, 1);
    if (tomorrow.month == today.month) {
      await tap(tester, _key('date-day-${tomorrow.day}'));
      expect(_selected(tester, 'date-day-${tomorrow.day}'), isFalse);
    }
    await tap(tester, _key('date-use'));
    expect(picked, today);
  });

  testWidgets('dia que o mês não tem fica por escolher', (tester) async {
    var closed = false;
    await open(
      tester,
      (_) => closed = true,
      initial: DateTime(today.year - 1, 1, 31),
    );
    await tap(tester, _key('date-month-2'));
    expect(find.text('Toque no dia'), findsOneWidget);
    await tap(tester, _key('date-use'));
    expect(closed, isFalse);
  });

  testWidgets('os anos antigos abrem num toque', (tester) async {
    await open(tester, (_) {});
    expect(_key('date-year-2004'), findsNothing);
    await tap(tester, _key('date-older'));
    await tap(tester, _key('date-year-2004'));
    expect(find.textContaining('de 2004'), findsWidgets);
  });

  for (final (size, scale) in [
    (const Size(360, 640), 1.0),
    (const Size(360, 740), 1.6),
    (const Size(1280, 800), 1.3),
  ]) {
    testWidgets('cabe em $size com letra $scale', (tester) async {
      await open(
        tester,
        (_) {},
        size: size,
        textScaler: TextScaler.linear(scale),
      );
      expect(tester.takeException(), isNull);
      await tap(tester, _key('date-older'));
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('no nascimento fica marcado o dia que vai ser gravado', (
    tester,
  ) async {
    phone(tester);
    final services = await signedInServices(['PROD'], style: UiStyle.guided);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const BirthScreen()));
    await tester.pumpAndSettle();
    Future<void> next() => tap(tester, _key('guided-next'));
    await tap(tester, _key('birth-unknown-mother'));
    await next();
    await tap(tester, _key('birth-sex-F'));
    await next();
    await tap(tester, _key('birth-no-tag'));
    await next();

    List<bool> marks() => [
      for (final key in ['birth-today', 'birth-yesterday', 'birth-other-day'])
        _selected(tester, key),
    ];
    expect(marks(), [true, false, false]);
    await tap(tester, _key('birth-yesterday'));
    expect(marks(), [false, true, false]);
    expect(find.text('Nasceu ontem'), findsOneWidget);

    await tap(tester, _key('birth-other-day'));
    await tap(tester, _key('date-year-${today.year - 1}'));
    await tap(tester, _key('date-month-5'));
    await tap(tester, _key('date-day-7'));
    await tap(tester, _key('date-use'));
    expect(marks(), [false, false, true]);
    expect(find.text('07/05/${(today.year - 1) % 100}'), findsOneWidget);

    await next();
    expect(
      services.outbox.entries.single.envelope.payload['birthDate'],
      startsWith('${today.year - 1}-05-07'),
    );
  });
}
