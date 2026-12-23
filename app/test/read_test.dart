import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/read/read_screen.dart';

import 'package:traceagro_app/domain/models.dart';

import 'support/test_session.dart';

const _chip = '982000123456789';

Future<AppServices> _services(
  String role, {
  Map<String, Object?>? extra,
}) async {
  final services = await signedInServices([role], style: UiStyle.guided);
  await seedHerd(
    services,
    animals: [
      {
        ...testAnimal('4201', rfid: _chip, weight: 312, paddockId: 'p1'),
        ...?extra,
      },
    ],
    paddocks: [
      {'id': 'p1', 'name': 'Pasto da Represa'},
    ],
  );
  return services;
}

Future<void> _open(
  WidgetTester tester,
  AppServices services, {
  TextScaler? textScaler,
}) async {
  await tester.pumpWidget(
    appWith(services, const ReadScreen(), textScaler: textScaler),
  );
  await tester.pumpAndSettle();
}

/// O leitor de chip age como teclado: dígitos e Enter.
Future<void> _scan(WidgetTester tester, String code) async {
  for (final digit in code.split('')) {
    await tester.sendKeyEvent(
      LogicalKeyboardKey(LogicalKeyboardKey.digit0.keyId + int.parse(digit)),
      character: digit,
    );
  }
  await tester.sendKeyEvent(LogicalKeyboardKey.enter);
  await tester.pumpAndSettle();
}

Finder _key(String key) => find.byKey(ValueKey(key));

Future<void> _tap(WidgetTester tester, String key) async {
  await tester.ensureVisible(_key(key));
  await tester.pump();
  await tester.tap(_key(key));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('chip lido mostra o animal e não grava nada', (tester) async {
    final services = await _services('TECN');
    await _open(tester, services);
    await _scan(tester, _chip);

    expect(find.text('4201'), findsOneWidget);
    expect(find.text('Bom para manejar'), findsOneWidget);
    expect(find.text('312 kg'), findsOneWidget);
    expect(find.text('Pasto da Represa'), findsOneWidget);
    expect(services.outbox.entries, isEmpty);

    services.herd.applyLocalWeighing('animal-4201', 330.5);
    await tester.pumpAndSettle();
    expect(find.text('330,5 kg'), findsOneWidget);

    await _tap(tester, 'read-again');
    expect(find.text('Qual é o animal?'), findsOneWidget);
  });

  testWidgets('número digitado acha o mesmo animal sem gravar', (tester) async {
    final services = await _services('TECN');
    await _open(tester, services);
    for (final d in '4201'.split('')) {
      await _tap(tester, 'pad-$d');
    }
    await _tap(tester, 'animal-row-animal-4201');

    expect(_key('read-details'), findsOneWidget);
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('veterinário acha o animal, mas não cadastra brinco novo', (
    tester,
  ) async {
    final services = await _services('VETE');
    await _open(tester, services);
    await _scan(tester, '111222333444555');
    expect(_key('read-retry'), findsOneWidget);
    expect(_key('read-register'), findsNothing);
    await _tap(tester, 'read-retry');
    await _scan(tester, _chip);
    expect(_key('read-vaccinate'), findsOneWidget);
    expect(_key('read-weigh'), findsNothing);
  });

  testWidgets('chip desconhecido mostra o código e não grava', (tester) async {
    final services = await _services('OPER');
    await _open(tester, services);
    await _scan(tester, '111222333444555');

    expect(find.text('111222333444555'), findsOneWidget);
    expect(_key('read-register'), findsOneWidget);
    expect(_key('read-weigh'), findsNothing);
    expect(services.outbox.entries, isEmpty);

    await _tap(tester, 'read-retry');
    expect(find.text('Qual é o animal?'), findsOneWidget);
  });

  testWidgets('registra o brinco lido só com número e figura', (tester) async {
    final services = await _services('OPER');
    await _open(tester, services);
    await _scan(tester, '111222333444555');
    await _tap(tester, 'read-register');
    for (final d in '77'.split('')) {
      await _tap(tester, 'pad-$d');
    }
    await _tap(tester, 'guided-next');
    await _tap(tester, 'new-animal-M');
    await _tap(tester, 'guided-next');
    expect(services.outbox.entries, isEmpty);
    await _tap(tester, 'guided-next');

    final event = services.outbox.entries.single;
    expect(event.kind, EventKind.registerAnimal);
    expect(event.envelope.payload, {
      'speciesCode': 'BOVINE',
      'sex': 'M',
      'birthType': 'IMPORTED_RECORD',
      'initialIdentifiers': [
        {'type': 'VISUAL', 'visualTagNumber': '77'},
        {'type': 'RFID', 'rfidCode': '111222333444555'},
      ],
    });
    final animal = services.herd.byRfid('111222333444555')!;
    expect(animal.ageMonths, isNull, reason: 'idade não se inventa');
  });

  // Doc 7 §3: pesagem é de OPER/TECN; vacina pede health.apply, que o PROD tem.
  for (final (role, weigh, vaccinate) in [
    ('OPER', true, false),
    ('PROD', false, true),
    ('TECN', true, true),
  ]) {
    testWidgets('$role vê só o que pode fazer', (tester) async {
      await _open(tester, await _services(role));
      await _scan(tester, _chip);

      expect(_key('read-weigh'), weigh ? findsOneWidget : findsNothing);
      expect(_key('read-vaccinate'), vaccinate ? findsOneWidget : findsNothing);
      // OPER troca só com aprovação de outra pessoa, que o app não colhe.
      expect(
        _key('read-retag'),
        role == 'OPER' ? findsNothing : findsOneWidget,
      );
      expect(_key('read-move'), findsOneWidget);
      expect(_key('read-details'), findsOneWidget);
    });
  }

  testWidgets('carência aparece com a data', (tester) async {
    final until = DateTime.now().add(const Duration(days: 10));
    await _open(
      tester,
      await _services(
        'TECN',
        extra: {'withdrawalUntil': until.toIso8601String()},
      ),
    );
    await _scan(tester, _chip);
    expect(find.textContaining('Em carência até'), findsOneWidget);
  });

  testWidgets('animal que morreu com a ficha aberta só deixa ver', (
    tester,
  ) async {
    final services = await _services('TECN');
    await _open(tester, services);
    await _scan(tester, _chip);
    services.herd.applyLocalDeath('animal-4201');
    await tester.pumpAndSettle();

    expect(find.text('Fora da fazenda: morreu'), findsOneWidget);
    expect(_key('read-weigh'), findsNothing);
    expect(_key('read-retag'), findsNothing);
    expect(_key('read-details'), findsOneWidget);
  });

  testWidgets('cabe em 360x740 com letra 1.5x', (tester) async {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await _open(
      tester,
      await _services('TECN'),
      textScaler: const TextScaler.linear(1.5),
    );
    await _tap(tester, 'pad-4');
    expect(tester.takeException(), isNull);
    await _tap(tester, 'animal-row-animal-4201');
    expect(tester.takeException(), isNull);
    await _tap(tester, 'read-again');
    await _scan(tester, '111222333444555');
    expect(tester.takeException(), isNull);
  });
}
