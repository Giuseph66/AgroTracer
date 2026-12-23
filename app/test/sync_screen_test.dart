import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/event_envelope.dart';
import 'package:traceagro_app/core/sync/outbox.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/sync/sync_screen.dart';

import 'support/test_session.dart';

void main() {
  late AppServices services;
  late RecordingVoice voice;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    voice = RecordingVoice();
    services = await signedInServices(
      ['OPER'],
      style: UiStyle.guided,
      voice: voice,
    );
  });
  tearDown(() {
    services.dispose();
    UiStyle.standard.apply();
  });

  OutboxEntry weigh(String tag) => services.outbox.enqueue(
    kind: EventKind.weighing,
    subjectId: 'animal-$tag',
    animalId: 'animal-$tag',
    subjectLabel: 'Brinco $tag',
    payload: {'weightKg': 301.5},
  );

  void actAs(String actorId) => services.outbox.setIdentity(
    EventIdentity(
      organizationId: 'org-1',
      actorId: actorId,
      deviceId: 'device-1',
      propertyId: 'property-1',
      appVersion: 'test',
    ),
  );

  Future<void> settle(WidgetTester tester) async {
    await tester.pump(Duration.zero);
    await tester.pump();
  }

  Future<void> open(WidgetTester tester, {TextScaler? scaler}) async {
    await tester.pumpWidget(
      appWith(services, const Scaffold(body: SyncScreen()), textScaler: scaler),
    );
    await settle(tester);
  }

  void tall(WidgetTester tester) {
    tester.view.physicalSize = const Size(412, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
  }

  testWidgets(
    'tudo enviado, depois esperando; envio não muda a frase nem repete '
    'a voz',
    (tester) async {
      tall(tester);
      await services.voice.setAuto(true);
      await open(tester);
      expect(find.text('Tudo enviado'), findsOneWidget);
      expect(find.text('Pode desligar o celular.'), findsOneWidget);
      expect(find.text('Tentar enviar'), findsNothing);

      final entry = weigh('4127');
      await settle(tester);
      expect(find.text('registro esperando internet'), findsOneWidget);
      expect(find.text('Tentar enviar'), findsOneWidget);
      expect(find.text('Pesagem'), findsOneWidget);
      expect(find.text('4127'), findsOneWidget);

      final spoken = voice.spoken.length;
      services.outbox.markSyncing([entry]);
      await settle(tester);
      expect(find.text('registro esperando internet'), findsOneWidget);
      services.outbox.requeue([entry]);
      await settle(tester);
      expect(voice.spoken.length, spoken);
    },
  );

  testWidgets('registro de outra pessoa não vira "Tudo enviado"', (
    tester,
  ) async {
    tall(tester);
    weigh('4127');
    actAs('actor-2');
    await open(tester);

    expect(find.text('Tudo enviado'), findsNothing);
    expect(
      find.text('1 registro de outra pessoa espera ela entrar'),
      findsOneWidget,
    );
    expect(find.text('Tentar enviar'), findsNothing);
  });

  testWidgets(
    'recusado: explica em português e só sai da lista com confirmação',
    (tester) async {
      tall(tester);
      await seedHerd(services, animals: [testAnimal('3950')]);
      final entry = weigh('3950');
      services.outbox.applyVerdict(
        entry.eventId,
        state: SyncState.conflict,
        code: 'IDENTIFIER_TAKEN',
        detail: 'RFID ABC já ativo no animal 0190-uuid',
      );
      await open(tester);

      expect(find.text('registro precisa de você'), findsOneWidget);
      expect(find.text('Esse chip já é de outro animal.'), findsOneWidget);
      expect(find.text('Ver animal'), findsOneWidget);
      expect(find.textContaining('uuid'), findsNothing);
      expect(find.text('IDENTIFIER_TAKEN'), findsNothing);

      await tester.tap(find.text('Tirar da lista'));
      await tester.pumpAndSettle();
      expect(services.outbox.entries, hasLength(1));
      await tester.tap(find.byKey(const ValueKey('sync-discard-confirm')));
      await tester.pumpAndSettle();
      expect(services.outbox.entries, isEmpty);
      expect(find.text('Tudo enviado'), findsOneWidget);
    },
  );

  testWidgets('tentar enviar sem servidor diz que continua guardado', (
    tester,
  ) async {
    tall(tester);
    weigh('4127');
    await open(tester);

    await tester.tap(find.text('Tentar enviar'));
    await tester.pumpAndSettle();

    expect(
      find.text('Não deu para enviar agora. Está guardado no celular.'),
      findsOneWidget,
    );
    expect(services.outbox.entries.single.state, SyncState.pendingSync);

    // A frase da falha não volta quando as contagens se repetem.
    services.outbox.applyVerdict(
      services.outbox.entries.single.eventId,
      state: SyncState.acceptedByApi,
    );
    await settle(tester);
    weigh('5000');
    await settle(tester);
    expect(find.textContaining('Não deu para enviar'), findsNothing);
  });

  testWidgets('cabe em 360x740 com letra 1.5x', (tester) async {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await seedHerd(services, animals: [testAnimal('3950')]);
    final bad = weigh('3950');
    services.outbox.applyVerdict(
      bad.eventId,
      state: SyncState.rejectedByApi,
      code: 'ERR-PES-001',
    );
    weigh('4127');
    actAs('actor-2');
    weigh('5000');
    actAs('actor-1');
    await open(tester, scaler: const TextScaler.linear(1.5));
    for (var i = 0; i < 8; i++) {
      await tester.drag(find.byType(ListView), const Offset(0, -500));
      await tester.pump();
      expect(tester.takeException(), isNull);
    }
  });
}
