import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/guided.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/birth/birth_screen.dart';
import 'package:traceagro_app/features/home/guided_home_screen.dart';
import 'package:traceagro_app/features/vaccination/vaccination_screen.dart';

import 'support/test_session.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  testWidgets('vários animais: mesmo lote, dose digitada e carência local', (
    tester,
  ) async {
    final services = await _open(tester, const VaccinationScreen());

    await _tap(tester, 'vac-product-IVM');
    await _next(tester);
    await _tap(tester, 'vac-mode-several');
    for (final tag in ['4201', '4202']) {
      await _type(tester, tag);
      await _tap(tester, 'animal-row-animal-$tag');
    }
    await _next(tester);
    expect(_nextButton(tester).onPressed, isNull, reason: 'dose começa vazia');
    await _type(tester, '2,');
    await _next(tester);
    expect(_nextButton(tester).onPressed, isNull, reason: 'via sem padrão');
    await _tap(tester, 'vac-route-IM');
    await _next(tester);
    expect(find.byKey(const ValueKey('vac-count')), findsOneWidget);
    expect(services.outbox.entries, isEmpty);
    await _next(tester);
    await tester.pumpAndSettle();

    final entries = services.outbox.entries.reversed.toList();
    expect(entries, hasLength(2));
    final batchId = entries.first.envelope.payload['batchId'];
    expect(batchId, isNotNull);
    for (final entry in entries) {
      expect(entry.kind, EventKind.vaccination);
      expect(entry.envelope.payload, {
        'productRef': 'IVM',
        'dosage': '2 ml',
        'route': 'IM',
        'batchNumber': null,
        'batchId': batchId,
      });
    }
    expect(services.herd.byId('animal-4201')!.inWithdrawal, isTrue);
    expect(find.byType(GuidedDoneScreen), findsOneWidget);
    services.dispose();
  });

  // A API passou a aceitar vacina do produtor (`health.apply`).
  testWidgets('produtor vacina a partir do Início', (tester) async {
    final services = await _open(
      tester,
      const GuidedHomeScreen(),
      role: 'PROD',
    );
    await tester.pumpAndSettle();
    await _tap(tester, 'home-action-vaccination');
    await tester.pumpAndSettle();
    await _tap(tester, 'vac-product-IVM');
    await _next(tester);
    await _tap(tester, 'vac-mode-paddock');
    await _tap(tester, 'vac-paddock-p1');
    await _next(tester);
    await _type(tester, '2');
    await _next(tester);
    await _tap(tester, 'vac-route-SC');
    await _next(tester);
    await _next(tester);
    await tester.pumpAndSettle();
    expect(services.outbox.entries.map((e) => e.kind), [
      EventKind.vaccination,
      EventKind.vaccination,
    ]);
    services.dispose();
  });

  testWidgets('nascimento com peso: parto, cria, vínculo e pesagem', (
    tester,
  ) async {
    final services = await _open(tester, const BirthScreen());

    await _type(tester, '4201');
    await _tap(tester, 'animal-row-animal-4201');
    await _next(tester);
    expect(_nextButton(tester).onPressed, isNull, reason: 'sexo sem padrão');
    await _tap(tester, 'birth-sex-M');
    await _next(tester);
    await _type(tester, '4202');
    expect(_nextButton(tester).onPressed, isNull, reason: 'brinco em uso');
    await _tap(tester, 'pad-erase');
    await _type(tester, '9');
    await _next(tester);
    await _type(tester, '9');
    expect(_nextButton(tester).onPressed, isNull, reason: 'fora da faixa');
    await _tap(tester, 'pad-erase');
    await _type(tester, '32');
    await _next(tester);
    await _next(tester);
    await tester.pumpAndSettle();

    final entries = services.outbox.entries.reversed.toList();
    expect(entries.map((e) => e.kind), [
      EventKind.calving,
      EventKind.registerAnimal,
      EventKind.offspringLink,
      EventKind.weighing,
    ]);
    final calfId = entries[1].envelope.animalId!;
    final birth = entries[0].envelope.payload['birthDate'];
    expect(entries[0].envelope.payload, {'calfId': calfId, 'birthDate': birth});
    expect(entries[1].envelope.payload, {
      'speciesCode': 'BOVINE',
      'sex': 'M',
      'birthType': 'BORN_ON_PROPERTY',
      'birthDate': birth,
      'breedCode': null,
      'damId': 'animal-4201',
      'initialIdentifiers': [
        {'type': 'VISUAL', 'visualTagNumber': '4209'},
      ],
    });
    expect(entries[2].envelope.payload, {'damId': 'animal-4201'});
    expect(entries[3].envelope.payload, {
      'weightKg': 32.0,
      'weightSource': 'MANUAL',
    });
    expect(services.herd.byId(calfId)!.lastWeightKg, 32);
    services.dispose();
  });

  testWidgets('sem mãe, sem brinco e sem peso: só o cadastro da cria', (
    tester,
  ) async {
    final services = await _open(tester, const BirthScreen());

    await _tap(tester, 'birth-unknown-mother');
    await _next(tester);
    await _tap(tester, 'birth-sex-F');
    await _next(tester);
    await _tap(tester, 'birth-no-tag');
    await _next(tester);
    await _tap(tester, 'birth-not-weighed');
    await _next(tester);
    await _next(tester);
    await tester.pumpAndSettle();

    final entry = services.outbox.entries.single;
    expect(entry.kind, EventKind.registerAnimal);
    expect(entry.envelope.payload.containsKey('damId'), isFalse);
    expect(entry.envelope.payload['initialIdentifiers'], isEmpty);

    // A cria sem brinco não pode fazer o próximo parto parecer duplicado.
    await _tap(tester, 'guided-done-again');
    await tester.pumpAndSettle();
    await _tap(tester, 'birth-unknown-mother');
    await _next(tester);
    await _tap(tester, 'birth-sex-F');
    await _next(tester);
    expect(find.textContaining('Já tem animal'), findsNothing);
    services.dispose();
  });

  // Doc 7: PROD registra nascimento e não pesagem; perguntar o peso criaria um
  // registro recusado na fila.
  testWidgets('PROD não é perguntado sobre o peso', (tester) async {
    final services = await _open(tester, const BirthScreen(), role: 'PROD');
    await _tap(tester, 'birth-unknown-mother');
    await _next(tester);
    await _tap(tester, 'birth-sex-F');
    await _next(tester);
    await _tap(tester, 'birth-no-tag');
    await _next(tester);
    expect(find.text('Está certo?'), findsOneWidget);
    await _next(tester);
    await tester.pumpAndSettle();
    expect(services.outbox.entries.single.kind, EventKind.registerAnimal);
    services.dispose();
  });

  testWidgets('cabe em 360×740 com letra 1,5×', (tester) async {
    final services = await _open(
      tester,
      const VaccinationScreen(),
      size: const Size(360, 740),
      scale: 1.5,
    );
    void fits(String where) =>
        expect(tester.takeException(), isNull, reason: where);

    fits('produto');
    await _tap(tester, 'vac-product-IVM');
    await _next(tester);
    fits('modo');
    await _tap(tester, 'vac-mode-paddock');
    await _tap(tester, 'vac-paddock-p1');
    fits('pasto');
    await _next(tester);
    await _type(tester, '5');
    fits('dose');
    await _next(tester);
    await _tap(tester, 'vac-route-SC');
    fits('via');
    await _next(tester);
    fits('conferir');
    await _next(tester);
    await tester.pumpAndSettle();
    fits('pronto');

    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(
      appWith(
        services,
        const BirthScreen(),
        textScaler: const TextScaler.linear(1.5),
      ),
    );
    await tester.pumpAndSettle();
    fits('mãe');
    await _type(tester, '4201');
    fits('linha do animal');
    await _tap(tester, 'animal-row-animal-4201');
    fits('mãe escolhida');
    await _next(tester);
    await _tap(tester, 'birth-sex-F');
    fits('sexo');
    await _next(tester);
    await _type(tester, '4201');
    fits('brinco');
    await _tap(tester, 'birth-no-tag');
    await _next(tester);
    await _type(tester, '30');
    fits('peso');
    await _next(tester);
    fits('conferir nascimento');
    await _next(tester);
    await tester.pumpAndSettle();
    fits('pronto nascimento');
    services.dispose();
  });
}

Future<AppServices> _open(
  WidgetTester tester,
  Widget screen, {
  String role = 'TECN',
  Size size = const Size(412, 915),
  double? scale,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final services = await signedInServices([role], style: UiStyle.guided);
  await seedHerd(
    services,
    animals: [
      testAnimal('4201', paddockId: 'p1'),
      testAnimal('4202', paddockId: 'p1'),
    ],
    paddocks: [
      {'id': 'p1', 'name': 'Pasto do rio'},
    ],
    vetProducts: [
      {'code': 'IVM', 'name': 'Ivermectina', 'withdrawalSlaughterDays': 28},
    ],
  );
  await tester.pumpWidget(
    appWith(
      services,
      screen,
      textScaler: scale == null ? null : TextScaler.linear(scale),
    ),
  );
  await tester.pump();
  return services;
}

ButtonStyleButton _nextButton(WidgetTester tester) =>
    tester.widget<ButtonStyleButton>(find.byKey(const ValueKey('guided-next')));

Future<void> _tap(WidgetTester tester, String key) async {
  final target = find.byKey(ValueKey(key));
  await tester.ensureVisible(target);
  // A pergunta, lá no alto da lista, só é medida ao rolar: a primeira posição
  // é estimativa.
  await tester.pump();
  await tester.ensureVisible(target);
  await tester.pump();
  // Com letra grande o cartão pode ser mais alto que a área visível: toca
  // perto do canto de cima, não no meio.
  await tester.tapAt(tester.getTopLeft(target) + const Offset(24, 24));
  await tester.pump();
}

Future<void> _next(WidgetTester tester) => _tap(tester, 'guided-next');

Future<void> _type(WidgetTester tester, String keys) async {
  for (final key in keys.split('')) {
    await _tap(tester, 'pad-$key');
  }
}
