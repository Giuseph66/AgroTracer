import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/pass/pass_screen.dart';

import 'support/fake_api.dart' show phone, tap;
import 'support/test_session.dart';

const _products = [
  {
    'code': 'B19',
    'name': 'Brucelose B19',
    'kind': 'VACCINE',
    'target': 'BRUCELLOSIS',
  },
  {
    'code': 'IVM',
    'name': 'Ivermectina',
    'kind': 'DEWORMER',
    'withdrawalSlaughterDays': 35,
  },
];

const _official = '076000000000001';

List<Map<String, Object?>> _herd() => [
  testAnimal('11', weight: 200, paddockId: 'p1', rfid: '999000000000011'),
  testAnimal('22', sex: 'M', paddockId: 'p2'),
  {
    ...testAnimal('33', paddockId: 'p1'),
    'officialAnimalId': '076 000000000009',
  },
];

Future<AppServices> _services(
  List<String> roles, {
  List<String>? permissions,
  UiStyle style = UiStyle.guided,
  List<Map<String, Object?>>? animals,
}) async {
  final services = await signedInServices(
    roles,
    permissions: permissions,
    style: style,
  );
  addTearDown(services.dispose);
  await seedHerd(
    services,
    animals: animals ?? _herd(),
    paddocks: [
      {'id': 'p1', 'name': 'Várzea'},
      {'id': 'p2', 'name': 'Alto'},
    ],
    vetProducts: _products,
  );
  return services;
}

Future<AppServices> _open(
  WidgetTester tester, {
  List<String> roles = const ['TECN'],
  Set<PassService>? services,
  String? productCode,
  List<String>? listTags,
  Size size = const Size(412, 1400),
  TextScaler? textScaler,
  UiStyle style = UiStyle.guided,
}) async {
  phone(tester, size);
  final app = await _services(roles, style: style);
  await tester.pumpWidget(
    appWith(
      app,
      PassScreen(
        services: services,
        product: app.herd.vetProducts
            .where((p) => p.code == productCode)
            .firstOrNull,
        animals: listTags == null
            ? null
            : [for (final t in listTags) app.herd.byId('animal-$t')!],
      ),
      textScaler: textScaler,
    ),
  );
  await tester.pumpAndSettle();
  return app;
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

/// Digita o brinco e toca na linha do animal.
Future<void> _find(WidgetTester tester, String tag) async {
  await _type(tester, tag);
  await tap(tester, _key('animal-row-animal-$tag'));
}

/// O leitor físico: teclas em rajada e Enter.
Future<void> _scan(WidgetTester tester, String code) async {
  for (final digit in code.split('')) {
    await tester.sendKeyEvent(LogicalKeyboardKey(0x30 + int.parse(digit)));
  }
  await tester.sendKeyEvent(LogicalKeyboardKey.enter);
  await tester.pumpAndSettle();
}

/// Fila em ordem de gravação.
List<(EventKind, String?, Map<String, Object?>)> _events(AppServices app) => [
  for (final e in app.outbox.entries.reversed)
    (e.kind, e.envelope.animalId, e.envelope.payload),
];

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({Voice.storageKey: true}));
  tearDown(UiStyle.standard.apply);

  testWidgets('cada papel só vê os serviços que pode', (tester) async {
    phone(tester);
    const cases = <(List<String>, List<String>?, Set<PassService>)>[
      (
        ['OPER'],
        null,
        {PassService.weigh, PassService.move, PassService.official},
      ),
      // Aplicar por delegação (Doc 7 "A").
      (
        ['OPER'],
        ['field.operate', 'health.apply'],
        {
          PassService.weigh,
          PassService.vaccinate,
          PassService.move,
          PassService.official,
        },
      ),
      (
        ['PROD'],
        null,
        {PassService.vaccinate, PassService.move, PassService.official},
      ),
      (
        ['TECN'],
        null,
        {
          PassService.weigh,
          PassService.vaccinate,
          PassService.move,
          PassService.official,
        },
      ),
      (['VETE'], null, {PassService.vaccinate}),
      (['ADMO'], null, {}),
      (['TRAN'], null, {}),
    ];
    for (final (roles, permissions, expected) in cases) {
      SharedPreferences.setMockInitialValues({Voice.storageKey: true});
      final app = await _services(roles, permissions: permissions);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(appWith(app, const PassScreen()));
      await tester.pumpAndSettle();
      for (final service in PassService.values) {
        expect(
          _key('pass-service-${service.name}'),
          expected.contains(service) ? findsOneWidget : findsNothing,
          reason: '$roles $permissions ${service.name}',
        );
      }
      if (expected.isEmpty) {
        expect(find.text('Seu acesso não faz esses serviços.'), findsOneWidget);
      }
    }
  });

  testWidgets('serviço pedido sem permissão não é desenhado nem gravado', (
    tester,
  ) async {
    await _open(tester, roles: ['PROD'], services: {PassService.weigh});
    expect(find.text('Seu acesso não faz esses serviços.'), findsOneWidget);
  });

  testWidgets('quatro serviços, dois animais: eventos, lotes e resumo', (
    tester,
  ) async {
    final app = await _open(tester);
    for (final service in PassService.values) {
      await tap(tester, _key('pass-service-${service.name}'));
    }
    await tap(tester, _next);
    await tap(tester, _key('pass-product-IVM'));
    await tap(tester, _next);
    expect(_enabled(tester), isFalse, reason: 'dose começa vazia');
    await _type(tester, '2');
    await tap(tester, _next);
    await tap(tester, _key('pass-route-SC'));
    await tap(tester, _next);
    await tap(tester, _key('pass-paddock-p2'));
    await tap(tester, _next);
    await tap(tester, _next); // começar

    await _find(tester, '11');
    expect(_enabled(tester), isFalse, reason: 'peso começa vazio');
    await _type(tester, '210');
    await tap(tester, _next);
    expect(find.text('Faltam 15 números.'), findsOneWidget);
    expect(_enabled(tester), isFalse);
    await _type(tester, '1');
    expect(find.text('O número oficial começa com 076.'), findsOneWidget);
    await tap(tester, _key('pad-erase'));
    await _type(tester, '07600000000000');
    expect(find.text('Falta 1 número.'), findsOneWidget);
    await _type(tester, '1');
    expect(find.text('Número completo.'), findsOneWidget);
    expect(find.text('0000'), findsNWidgets(2), reason: 'em grupos');
    await tap(tester, _next);
    expect(app.outbox.entries, isEmpty, reason: 'só grava ao confirmar');
    await tap(tester, _next);

    // Voltou direto para a fila.
    expect(find.text('Qual animal?'), findsOneWidget);
    expect(find.textContaining('1 passou · último 11'), findsWidgets);

    final first = _events(app);
    final vaccineBatch = first[1].$3['batchId'];
    final moveBatch = first[2].$3['batchId'];
    expect(first.map((e) => e.$1), [
      EventKind.weighing,
      EventKind.vaccination,
      EventKind.paddockChange,
      EventKind.linkIdentifier,
    ]);
    expect(first.map((e) => e.$2), everyElement('animal-11'));
    expect(first[0].$3, {'weightKg': 210.0, 'weightSource': 'MANUAL'});
    expect(first[1].$3, {
      'productRef': 'IVM',
      'dosage': '2 ml',
      'route': 'SC',
      'batchNumber': null,
      'batchId': vaccineBatch,
    });
    expect(first[2].$3, {'paddockId': 'p2', 'batchId': moveBatch});
    expect(first[3].$3, {'officialNumber': _official});
    final animal = app.herd.byId('animal-11')!;
    expect(animal.lastWeightKg, 210);
    expect(animal.paddockId, 'p2');
    expect(animal.inWithdrawal, isTrue);
    expect(animal.officialAnimalId, '076 000000000001');

    // Segundo: macho, já no pasto de destino e sem brinco oficial.
    await _find(tester, '22');
    expect(find.text('Já está em Alto.'), findsOneWidget);
    await _type(tester, '300');
    await tap(tester, _next);
    await tap(tester, _key('pass-official-skip'));
    await tap(tester, _next);
    await tap(tester, _next);

    final second = _events(app).skip(4).toList();
    expect(second.map((e) => e.$1), [
      EventKind.weighing,
      EventKind.vaccination,
    ]);
    expect(second[1].$3['batchId'], vaccineBatch, reason: 'mesma passada');

    await tap(tester, _key('pass-finish'));
    expect(find.textContaining('2 animais passaram.'), findsOneWidget);
    expect(find.textContaining('Pesados: 2.'), findsOneWidget);
    expect(find.textContaining('Vacinados: 2.'), findsOneWidget);
    expect(find.textContaining('Mudaram de pasto: 1.'), findsOneWidget);
    expect(find.textContaining('Número oficial: 1.'), findsOneWidget);
  });

  testWidgets('quem já passou só repete se a pessoa insistir', (tester) async {
    final app = await _open(tester, services: {PassService.weigh});
    Future<void> weigh(String kg) async {
      await _type(tester, kg);
      await tap(tester, _next);
      await tap(tester, _next);
    }

    await _find(tester, '11');
    await weigh('205');
    await _find(tester, '11');
    expect(find.text('Este já passou.'), findsOneWidget);
    await tap(tester, _key('pass-other'));
    expect(app.outbox.entries, hasLength(1));

    await _find(tester, '11');
    await tap(tester, _key('pass-repeat'));
    await weigh('206');
    expect(app.outbox.entries, hasLength(2));
    expect(find.textContaining('1 passou'), findsWidgets);
  });

  testWidgets('variação acima de 30% avisa e grava; voltar não grava', (
    tester,
  ) async {
    final app = await _open(tester, services: {PassService.weigh});
    await _find(tester, '11');
    await tap(tester, _key('guided-back'));
    expect(find.text('Qual animal?'), findsOneWidget);
    expect(app.outbox.entries, isEmpty);

    await _find(tester, '11');
    await _type(tester, '300');
    await tap(tester, _next);
    expect(
      find.text('Muito mais pesado que da última vez. Confira.'),
      findsOneWidget,
    );
    await tap(tester, _next);
    expect(app.outbox.entries, hasLength(1));
  });

  testWidgets('número oficial: leitor, repetido e quem já tem', (tester) async {
    final app = await _open(tester, services: {PassService.official});
    await _find(tester, '11');
    await _scan(tester, '999000000000011');
    expect(
      find.text('Esse chip não traz o número oficial. Digite.'),
      findsOneWidget,
    );
    await _type(tester, '076000000000009');
    expect(find.text('Esse número é do brinco 33.'), findsOneWidget);
    expect(_enabled(tester), isFalse);
    for (var i = 0; i < 15; i++) {
      await tap(tester, _key('pad-erase'));
    }
    await _scan(tester, _official);
    expect(find.text('Número completo.'), findsOneWidget);
    await tap(tester, _next);
    await tap(tester, _next);
    expect(_events(app).single.$3, {'officialNumber': _official});

    // O número que está na fila já não serve para outro animal.
    await _find(tester, '22');
    await _type(tester, _official);
    expect(find.text('Esse número é do brinco 11.'), findsOneWidget);
    await tap(tester, _key('guided-back'));

    // Quem já tem não é perguntado, e nada é gravado.
    await _find(tester, '33');
    expect(find.text('Nada para gravar.'), findsOneWidget);
    expect(find.text('Próximo animal'), findsOneWidget);
    await tap(tester, _next);
    expect(app.outbox.entries, hasLength(1));
    await tap(tester, _key('pass-finish'));
    expect(find.textContaining('2 animais passaram.'), findsOneWidget);
    expect(find.textContaining('Número oficial: 1.'), findsOneWidget);
  });

  testWidgets('brucelose em macho: barrado sozinho, pulado com outro serviço', (
    tester,
  ) async {
    Future<void> setup() async {
      await _type(tester, '2');
      await tap(tester, _next);
      await tap(tester, _key('pass-route-SC'));
      await tap(tester, _next);
      await tap(tester, _next);
    }

    var app = await _open(
      tester,
      services: {PassService.vaccinate},
      productCode: 'B19',
    );
    await setup();
    await _find(tester, '22');
    expect(
      find.text('Brinco 22 é macho. Macho não toma vacina de brucelose.'),
      findsOneWidget,
    );
    expect(app.outbox.entries, isEmpty);

    await tester.pumpWidget(const SizedBox());
    SharedPreferences.setMockInitialValues({Voice.storageKey: true});
    app = await _open(
      tester,
      services: {PassService.weigh, PassService.vaccinate},
      productCode: 'B19',
    );
    await setup();
    await _find(tester, '22');
    expect(
      find.text('Macho não toma vacina de brucelose. Não vai vacinar.'),
      findsOneWidget,
    );
    await _type(tester, '300');
    await tap(tester, _next);
    await tap(tester, _next);
    expect(_events(app).map((e) => e.$1), [EventKind.weighing]);
  });

  testWidgets('lista: conta quem falta e recusa quem é de fora', (
    tester,
  ) async {
    final app = await _open(
      tester,
      services: {PassService.weigh},
      listTags: ['11', '33'],
    );
    expect(find.text('Faltam 2 animais.'), findsOneWidget);
    await _find(tester, '22');
    expect(find.text('Brinco 22 não está nesta lista.'), findsOneWidget);
    for (final tag in ['11', '33']) {
      await _find(tester, tag);
      await _type(tester, '200');
      await tap(tester, _next);
      await tap(tester, _next);
    }
    expect(find.text('Todos passaram.'), findsOneWidget);
    expect(app.outbox.entries, hasLength(2));
  });

  testWidgets('lista toda passada oferece voltar, não outra passada', (
    tester,
  ) async {
    await _open(tester, services: {PassService.weigh}, listTags: ['11']);
    await _find(tester, '11');
    await _type(tester, '200');
    await tap(tester, _next);
    await tap(tester, _next);
    await tap(tester, _key('pass-finish'));
    expect(find.text('Voltar para a lista'), findsOneWidget);
    expect(find.text('Nova passada'), findsNothing);
  });

  testWidgets('recusa é falada, também na segunda vez', (tester) async {
    phone(tester);
    final voice = RecordingVoice();
    final app = await signedInServices(['TECN'], voice: voice);
    addTearDown(app.dispose);
    await seedHerd(app, animals: _herd());
    await app.voice.init();
    await tester.pumpWidget(
      appWith(
        app,
        PassScreen(
          services: const {PassService.weigh},
          animals: [app.herd.byId('animal-11')!],
        ),
      ),
    );
    await tester.pumpAndSettle();
    for (var i = 0; i < 2; i++) {
      voice.spoken.clear();
      await _find(tester, '22');
      expect(
        voice.spoken.any((s) => s.contains('não está nesta lista')),
        isTrue,
        reason: 'vez ${i + 1}',
      );
    }
  });

  testWidgets('em carência avisa', (tester) async {
    final app = await _services(
      ['TECN'],
      animals: [
        {
          ...testAnimal('11'),
          'withdrawalUntil': DateTime.now()
              .add(const Duration(days: 10))
              .toIso8601String(),
        },
      ],
    );
    phone(tester);
    await tester.pumpWidget(
      appWith(app, const PassScreen(services: {PassService.weigh})),
    );
    await tester.pumpAndSettle();
    await _find(tester, '11');
    expect(find.textContaining('Em carência até'), findsOneWidget);
  });

  for (final style in UiStyle.values) {
    for (final scale in [1.0, 2.0]) {
      testWidgets('360×640 sem estouro: ${style.name}, letra $scale', (
        tester,
      ) async {
        final app = await _open(
          tester,
          size: const Size(360, 640),
          textScaler: TextScaler.linear(scale),
          style: style,
        );
        for (final service in PassService.values) {
          await tap(tester, _key('pass-service-${service.name}'));
        }
        await tap(tester, _next);
        // Com a letra dobrada o cartão é mais alto que a área: toca no alto
        // dele, como faria o dedo.
        await tester.ensureVisible(_key('pass-product-IVM'));
        await tester.pumpAndSettle();
        await tester.tapAt(
          tester.getTopLeft(_key('pass-product-IVM')) + const Offset(40, 40),
        );
        await tester.pumpAndSettle();
        await tap(tester, _next);
        await _type(tester, '2');
        await tap(tester, _next);
        await tap(tester, _key('pass-route-SC'));
        await tap(tester, _next);
        await tap(tester, _key('pass-paddock-p2'));
        await tap(tester, _next);
        await tap(tester, _next);
        await _find(tester, '11');
        await _type(tester, '900');
        await tap(tester, _next);
        await _type(tester, _official);
        await tap(tester, _next);
        await tap(tester, _next);
        expect(app.outbox.entries, hasLength(4));
        expect(_key('pass-finish').hitTestable(), findsOneWidget);
        await _find(tester, '11');
        await tap(tester, _key('pass-other'));
        await tap(tester, _key('pass-finish'));
        expect(find.textContaining('1 animal passou.'), findsOneWidget);
        expect(tester.takeException(), isNull);
        for (final scrollable in tester.widgetList<Scrollable>(
          find.byType(Scrollable),
        )) {
          expect(axisDirectionToAxis(scrollable.axisDirection), Axis.vertical);
        }
      });
    }
  }
}
