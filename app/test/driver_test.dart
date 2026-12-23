import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/sync_service.dart';
import 'package:traceagro_app/core/tracking/position_source.dart';
import 'package:traceagro_app/core/tracking/trip_tracker.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/driver/trip_tracking.dart';
import 'package:traceagro_app/features/home/home_actions.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_api.dart';
import 'support/fake_positions.dart';
import 'support/test_session.dart';

Map<String, Object?> _trip() => {
  'shipmentId': 'ship-1',
  'status': 'DISPATCHED',
  'animalCount': 12,
  'originName': 'Fazenda Boa Vista',
  'destinationName': 'Frigorífico Central',
  'vehiclePlate': 'ABC1D23',
  'gtaNumber': 'GO-998877',
};

/// `GET /v1/driver/me`, como a API nova devolve.
Map<String, Object?> _me({bool tracking = true}) => {
  'driver': {
    'name': 'João da Silva',
    'phone': '64999998888',
    'licenseCategory': 'E',
    'licenseValidUntil': '2099-03-10',
    'carrierName': 'Boi na Estrada',
  },
  'organizationName': 'Fazenda Boa Vista',
  'tracking': {'enabled': tracking, 'intervalSeconds': 30},
  'trips': [
    _trip(),
    {
      ..._trip(),
      'shipmentId': 'ship-0',
      'status': 'RECEIVED',
      'destinationName': 'Leilão do Vale',
      'animalCount': 1,
      'dispatchedAt': '2026-07-01T12:00:00Z',
      'receivedAt': '2026-07-02T12:00:00Z',
    },
  ],
  'stats': {'trips': 34, 'open': 1},
};

/// O que a API recusa para quem só dirige.
const _forbidden = [
  '/animals',
  '/paddocks',
  '/conflicts',
  '/anchors',
  '/vet-products',
  '/alerts',
  '/properties',
];

Finder _key(String name) => find.byKey(ValueKey(name));

Future<AppServices> _open(
  WidgetTester tester,
  FakeApi api, {
  UiStyle style = UiStyle.guided,
  RecordingVoice? voice,
  FakePositions? positions,
}) async {
  phone(tester, const Size(412, 2200));
  final services = await appServices(
    api,
    style: style,
    voice: voice,
    positions: positions,
  );
  addTearDown(services.dispose);
  // Quem passa um motor de voz quer ouvir: a voz nasce calada.
  if (voice != null) await services.voice.setAuto(true);
  await tester.pumpWidget(appWith(services, const AppShell()));
  await tester.pumpAndSettle();
  return services;
}

/// Quatro toques: o que houve, por quê, onde, avisar.
Future<void> _alert(WidgetTester tester) async {
  await tap(tester, _key('alert-ship-1'));
  await tap(tester, _key('checkpoint-kind-STOPPED'));
  await tap(tester, _key('guided-next'));
  await tap(tester, _key('checkpoint-reason-SLEEP'));
  await tap(tester, _key('guided-next'));
  await tap(tester, _key('checkpoint-place-1'));
  await tap(tester, _key('guided-next'));
  await tap(tester, _key('guided-next'));
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({Voice.storageKey: true}));
  tearDown(UiStyle.standard.apply);

  for (final style in UiStyle.values) {
    testWidgets(
      '${style.name}: o Início é a viagem e nada proibido é chamado',
      (tester) async {
        final api = FakeApi(['TRAN'])..shipments = [_trip()];
        final services = await _open(tester, api, style: style);

        expect(find.text('12 animais'), findsOneWidget);
        expect(find.text('Fazenda Boa Vista'), findsOneWidget);
        expect(find.text('Frigorífico Central'), findsOneWidget);
        expect(find.text('Avisar da viagem'), findsOneWidget);
        expect(find.text('Animais'), findsNothing);
        expect(find.text('Ler brinco'), findsNothing);
        // Conectado mesmo sem poder ler o rebanho nem as provas.
        expect(services.sync.connectivity, ConnectivityState.online);

        // Passa pelo relógio da fila e da busca, e por Ajustes.
        await tester.pump(const Duration(seconds: 40));
        await tester.pumpAndSettle();
        if (style.isGuided) {
          await tap(tester, _key('driver-settings'));
        } else {
          await tap(tester, find.text('Ajustes').last);
        }
        for (final path in api.paths) {
          for (final part in _forbidden) {
            expect(path.contains(part), isFalse, reason: path);
          }
        }
        services.sync.stop();
      },
    );
  }

  testWidgets('sem internet o aviso fica na fila e sobe depois', (
    tester,
  ) async {
    final api = FakeApi(['TRAN'])..shipments = [_trip()];
    final services = await _open(tester, api);
    api.offline = true;

    await _alert(tester);
    final entry = services.outbox.entries.single;
    expect(entry.kind, EventKind.shipmentCheckpoint);
    expect(entry.envelope.subjectType, 'SHIPMENT');
    expect(entry.envelope.propertyId, 'farm-A');
    // O aviso é da viagem: a API recusa se vier com animal.
    expect(entry.envelope.toJson().containsKey('animalId'), isFalse);
    expect(entry.envelope.payload, {
      'shipmentId': 'ship-1',
      'kind': 'STOPPED',
      'reason': 'SLEEP',
      'place': 'No posto',
    });
    await tap(tester, find.text('Ver viagem'));
    expect(find.text('Aviso: Parei: vou dormir'), findsOneWidget);

    await tester.pump(const Duration(seconds: 40));
    await tester.pumpAndSettle();
    expect(api.received, isEmpty);
    expect(find.text('1 registro esperando internet'), findsOneWidget);
    expect(find.text('Sem internet. Viagem da última vez.'), findsOneWidget);
    expect(find.text('12 animais'), findsOneWidget);

    api.offline = false;
    await tester.pump(const Duration(seconds: 9));
    await tester.pumpAndSettle();
    expect(api.received.single['eventType'], 'SHIPMENT_CHECKPOINT');
    expect(find.text('Tudo enviado'), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('abastecer já diz o lugar; só parei e problema se avisam', (
    tester,
  ) async {
    final api = FakeApi(['TRAN'])..shipments = [_trip()];
    final services = await _open(tester, api);
    await tap(tester, _key('alert-ship-1'));
    expect(_key('checkpoint-kind-PASSED'), findsNothing);
    expect(_key('checkpoint-kind-NEAR'), findsNothing);
    await tap(tester, _key('checkpoint-kind-STOPPED'));
    await tap(tester, _key('guided-next'));
    await tap(tester, _key('checkpoint-reason-FUEL'));
    await tap(tester, _key('guided-next'));
    expect(_key('checkpoint-place-1'), findsNothing);
    await tap(tester, _key('guided-next'));
    expect(services.outbox.entries.single.envelope.payload, {
      'shipmentId': 'ship-1',
      'kind': 'STOPPED',
      'reason': 'FUEL',
      'place': 'No posto',
    });
    services.sync.stop();
  });

  testWidgets('viagem nova com outra rastreada: pergunta se quer trocar', (
    tester,
  ) async {
    final api = FakeApi(['TRAN'])..shipments = [_trip()];
    final services = await _open(tester, api);
    await services.tracker.turnOn('ship-1');
    await tester.pumpAndSettle();
    expect(_key('driver-switch-trip'), findsNothing);

    api.shipments = [
      _trip(),
      {..._trip(), 'shipmentId': 'ship-2', 'destinationName': 'Leilão Novo'},
    ];
    await tester.pump(const Duration(seconds: 31));
    await tester.pumpAndSettle();
    expect(_key('driver-switch-trip'), findsOneWidget);
    expect(find.textContaining('Frigorífico Central? Trocar'), findsNothing);
    expect(find.textContaining('para Leilão Novo?'), findsOneWidget);

    await tap(tester, _key('switch-yes'));
    expect(services.tracker.activeShipmentId, 'ship-2');
    // Não pergunta de volta pela que acabou de deixar.
    expect(_key('driver-switch-trip'), findsNothing);
    await services.tracker.turnOff();
    services.sync.stop();
  });

  testWidgets('sair no meio da viagem só deslizando', (tester) async {
    final api = FakeApi(['TRAN'])..shipments = [_trip()];
    final services = await _open(tester, api);
    api.offline = true;
    await tap(tester, _key('driver-settings'));
    await tap(tester, _key('settings-logout'));
    expect(find.text('Você está em viagem. Sair mesmo?'), findsOneWidget);
    expect(_key('logout-confirm'), findsNothing);

    // Meio caminho volta para o começo.
    await tester.drag(_key('logout-slide'), const Offset(60, 0));
    await tester.pumpAndSettle();
    expect(services.auth.isAuthenticated, isTrue);

    final start = tester.getRect(_key('logout-slide')).centerLeft;
    await tester.dragFrom(start + const Offset(28, 0), const Offset(600, 0));
    await tester.pumpAndSettle();
    expect(services.auth.isAuthenticated, isFalse);
    services.sync.stop();
  });

  testWidgets('sem viagem: diz isso, com figura', (tester) async {
    final services = await _open(tester, FakeApi(['TRAN']));
    expect(find.text('Nenhuma viagem agora.'), findsOneWidget);
    expect(find.byIcon(driverTripAction.icon), findsOneWidget);
    expect(find.text('Avisar da viagem'), findsNothing);
    services.sync.stop();
  });

  testWidgets('sem nunca ter baixado e sem rede: não diz que não tem', (
    tester,
  ) async {
    phone(tester);
    final api = FakeApi(['TRAN']);
    final services = await appServices(api);
    addTearDown(services.dispose);
    api.offline = true;
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    expect(find.text('Sem internet. Não sei se tem viagem.'), findsOneWidget);
    expect(find.text('Nenhuma viagem agora.'), findsNothing);
    services.sync.stop();
  });

  testWidgets(
    'aparelho de todos: não mexe no rebanho nem na lista da fazenda',
    (tester) async {
      const herd = 'traceagro.herd-cache.v2.farm-A';
      const farmTrips = 'traceagro.shipments.v1.farm-A';
      SharedPreferences.setMockInitialValues({
        Voice.storageKey: true,
        herd: '{"animals":[],"marca":1}',
        farmTrips:
            '{"list":[{"shipmentId":"da-fazenda","status":"DISPATCHED"}],'
            '"animals":{}}',
      });
      phone(tester);
      final api = FakeApi(['TRAN']);
      final services = await appServices(api);
      addTearDown(services.dispose);
      api.offline = true;
      await services.herd.restoreCache();
      await services.herd.refresh();
      await tester.pumpWidget(appWith(services, const AppShell()));
      await tester.pumpAndSettle();

      expect(_key('driver-trip-da-fazenda'), findsNothing);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString(herd), '{"animals":[],"marca":1}');
      services.sync.stop();
    },
  );

  group('rastreio', () {
    FakeApi road({bool tracking = true}) => FakeApi(['TRAN'])
      ..shipments = [_trip()]
      ..objects['/driver/me'] = _me(tracking: tracking);

    TripPoint here() =>
        TripPoint(lat: -17.88, lon: -51.72, recordedAt: DateTime.now().toUtc());

    testWidgets('diz o que manda e para quem antes de pedir, e liga', (
      tester,
    ) async {
      final api = road();
      final gps = FakePositions();
      final voice = RecordingVoice();
      final services = await _open(tester, api, positions: gps, voice: voice);
      expect(_key('tracking-off'), findsOneWidget);
      expect(gps.asked, 0);

      await tap(tester, _key('tracking-turn-on'));
      expect(gps.asked, 0, reason: 'primeiro explica');
      expect(find.textContaining('para Fazenda Boa Vista'), findsOneWidget);
      await tap(tester, _key('tracking-no'));
      expect(gps.asked, 0);
      expect(gps.watching, isFalse);

      await tap(tester, _key('tracking-turn-on'));
      await tap(tester, _key('tracking-yes'));
      expect(gps.asked, 1);
      expect(gps.watching, isTrue);
      expect(_key('tracking-searching'), findsOneWidget);
      expect(find.textContaining('A fazenda vê'), findsNothing);
      expect(voice.spoken.last, startsWith('Rastreio ligado'));

      gps.emit(here());
      await tester.pumpAndSettle();
      expect(_key('tracking-on'), findsOneWidget);
      expect(api.positions['ship-1'], hasLength(1));
      expect(
        find.textContaining('A posição saiu agora há pouco'),
        findsOneWidget,
      );

      await tap(tester, _key('tracking-turn-off'));
      expect(gps.watching, isFalse);
      expect(_key('tracking-off'), findsOneWidget);
      expect(voice.spoken.last, startsWith('Rastreio desligado'));
      services.sync.stop();
    });

    testWidgets('sem internet diz que está guardando, sem falar de novo', (
      tester,
    ) async {
      final api = road();
      final gps = FakePositions();
      final voice = RecordingVoice();
      final services = await _open(tester, api, positions: gps, voice: voice);
      await services.tracker.turnOn('ship-1');
      await tester.pumpAndSettle();
      final said = voice.spoken.length;
      api.offline = true;
      gps.emit(here());
      await tester.pumpAndSettle();
      expect(_key('tracking-saving'), findsOneWidget);
      expect(_key('tracking-turn-off'), findsOneWidget);
      expect(voice.spoken, hasLength(said));
      await services.tracker.turnOff();
      services.sync.stop();
    });

    for (final (block, words, button) in [
      (TrackingBlock.gpsOff, 'O GPS está desligado', 'tracking-settings'),
      (TrackingBlock.denied, 'O celular não deixou', 'tracking-retry'),
      (
        TrackingBlock.deniedForever,
        'O celular não deixou',
        'tracking-settings',
      ),
      (TrackingBlock.unsupported, 'Não achei a posição', null),
    ]) {
      testWidgets('${block.name}: diz o que fazer, com voz', (tester) async {
        final gps = FakePositions()..block = block;
        final voice = RecordingVoice();
        final services = await _open(
          tester,
          road(),
          positions: gps,
          voice: voice,
        );
        await tap(tester, _key('tracking-turn-on'));
        await tap(tester, _key('tracking-yes'));
        expect(find.text(words), findsOneWidget);
        expect(voice.spoken.last, startsWith(words));
        expect(gps.watching, isFalse);
        if (button != null) await tap(tester, _key(button));
        expect(gps.opened, button == 'tracking-settings' ? [block] : isEmpty);

        expect(_key('tracking-turn-off'), findsOneWidget);

        // Resolveu e voltou para o app: liga sozinho.
        gps.block = null;
        for (final state in const [
          AppLifecycleState.inactive,
          AppLifecycleState.hidden,
          AppLifecycleState.paused,
          AppLifecycleState.hidden,
          AppLifecycleState.inactive,
          AppLifecycleState.resumed,
        ]) {
          tester.binding.handleAppLifecycleStateChanged(state);
        }
        await tester.pumpAndSettle();
        expect(_key('tracking-searching'), findsOneWidget);
        await services.tracker.turnOff();
        services.sync.stop();
      });
    }

    testWidgets('chegou: a viagem some da lista e o rastreio para', (
      tester,
    ) async {
      final api = road();
      final gps = FakePositions();
      final services = await _open(tester, api, positions: gps);
      await services.tracker.turnOn('ship-1');
      api.shipments = [
        {..._trip(), 'status': 'RECEIVED'},
      ];
      await tester.pump(const Duration(seconds: 31));
      await tester.pumpAndSettle();
      expect(gps.watching, isFalse);
      expect(find.text('Nenhuma viagem agora.'), findsOneWidget);
      services.sync.stop();
    });

    testWidgets('sair da conta para na hora', (tester) async {
      final gps = FakePositions();
      final services = await _open(tester, road(), positions: gps);
      await services.tracker.turnOn('ship-1');
      expect(gps.watching, isTrue);
      await services.auth.logout();
      expect(gps.watching, isFalse);
      services.sync.stop();
    });

    testWidgets('reabriu o app com ele ligado: volta sozinho', (tester) async {
      SharedPreferences.setMockInitialValues({
        Voice.storageKey: true,
        TripTracker.onKey('actor-1'): 'ship-1',
      });
      final gps = FakePositions();
      final services = await _open(tester, road(), positions: gps);
      expect(gps.watching, isTrue);
      expect(gps.asked, 0);
      expect(_key('tracking-searching'), findsOneWidget);
      await services.tracker.turnOff();
      services.sync.stop();
    });

    testWidgets('a fazenda não usa: diz isso e não oferece', (tester) async {
      final services = await _open(tester, road(tracking: false));
      expect(find.text('Sem rastreio'), findsOneWidget);
      expect(_key('tracking-turn-on'), findsNothing);
      services.sync.stop();
    });

    testWidgets('API antiga: a viagem continua, sem rastreio nem dados', (
      tester,
    ) async {
      final services = await _open(
        tester,
        FakeApi(['TRAN'])..shipments = [_trip()],
      );
      expect(find.text('12 animais'), findsOneWidget);
      expect(find.byType(TrackingPanel), findsNothing);
      expect(_key('driver-data'), findsNothing);
      services.sync.stop();
    });
  });

  testWidgets('placa, guia, meus dados e minhas viagens, também sem internet', (
    tester,
  ) async {
    final api = FakeApi(['TRAN'])
      ..shipments = [_trip()]
      ..objects['/driver/me'] = _me();
    final services = await _open(tester, api);
    expect(find.text('ABC1D23'), findsOneWidget);
    expect(find.text('GO-998877'), findsOneWidget);

    // A tela renasce sem internet: vale a cópia.
    api.offline = true;
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    await tap(tester, _key('driver-data'));
    expect(find.text('Sem internet. É a última cópia.'), findsOneWidget);
    expect(find.text('(64) 99999-8888'), findsOneWidget);
    expect(find.text('Categoria E'), findsOneWidget);
    expect(find.text('10/03/2099'), findsOneWidget);
    expect(find.text('Boi na Estrada'), findsOneWidget);
    await tap(tester, _key('guided-appbar-back'));

    await tap(tester, _key('driver-trips'));
    expect(find.text('As últimas 2 de 34 viagens.'), findsOneWidget);
    expect(_key('past-trip-ship-0'), findsOneWidget);
    expect(find.text('Para Leilão do Vale'), findsOneWidget);
    expect(find.text('Chegou'), findsOneWidget);
    expect(find.text('Saiu 01/07 · Chegou 02/07'), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('CNH vencida avisa; o que falta aparece como não informado', (
    tester,
  ) async {
    final api = FakeApi(['TRAN'])
      ..objects['/driver/me'] = {
        ..._me(),
        'driver': {
          'name': 'João',
          'phone': null,
          'licenseCategory': null,
          'licenseValidUntil': '2020-01-01',
          'carrierName': null,
        },
        'trips': <Object>[],
        'stats': {'trips': 0, 'open': 0},
      };
    final services = await _open(tester, api);
    await tap(tester, _key('driver-data'));
    expect(find.text('CNH vencida'), findsOneWidget);
    expect(find.text('Não informado'), findsOneWidget);
    expect(find.text('Não informada'), findsNWidgets(2));
    await tap(tester, _key('guided-appbar-back'));
    await tap(tester, _key('driver-trips'));
    expect(find.text('Você ainda não fez viagem.'), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('sem cópia e sem internet não diz que não tem viagem', (
    tester,
  ) async {
    phone(tester);
    final api = FakeApi(['TRAN']);
    final services = await appServices(api);
    addTearDown(services.dispose);
    api.offline = true;
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    await tap(tester, _key('driver-trips'));
    expect(
      find.text('Sem internet. Ainda não peguei suas viagens.'),
      findsOneWidget,
    );
    expect(find.text('Você ainda não fez viagem.'), findsNothing);
    services.sync.stop();
  });

  test(
    'quem dirige e também trabalha na fazenda não é "só motorista"',
    () async {
      for (final (roles, only) in [
        (['TRAN'], true),
        (['TRAN', 'PUBL'], true),
        (['TRAN', 'OPER'], false),
        (['OPER'], false),
      ]) {
        final session = await signedInSession(roles);
        expect(session.onlyDrives, only, reason: '$roles');
      }
      expect(
        driverTripAction.access.allows(await signedInSession(['TRAN'])),
        isTrue,
      );
      expect(
        driverTripAction.access.allows(await signedInSession(['OPER'])),
        isFalse,
      );
    },
  );
}
