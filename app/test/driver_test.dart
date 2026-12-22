import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/sync_service.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/home/home_actions.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

Map<String, Object?> _trip() => {
  'shipmentId': 'ship-1',
  'status': 'DISPATCHED',
  'animalCount': 12,
  'originName': 'Fazenda Boa Vista',
  'destinationName': 'Frigorífico Central',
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
}) async {
  phone(tester);
  final services = await appServices(api, style: style);
  addTearDown(services.dispose);
  await tester.pumpWidget(appWith(services, const AppShell()));
  await tester.pumpAndSettle();
  return services;
}

/// Três toques: o que houve, onde, avisar.
Future<void> _alert(WidgetTester tester) async {
  await tap(tester, _key('alert-ship-1'));
  await tap(tester, _key('checkpoint-kind-STOPPED'));
  await tap(tester, _key('guided-next'));
  await tap(tester, _key('checkpoint-place-1'));
  await tap(tester, _key('guided-next'));
  await tap(tester, _key('guided-next'));
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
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
      'place': 'No posto',
    });
    await tap(tester, find.text('Ver viagem'));
    expect(find.text('Aviso: Parei'), findsOneWidget);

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
