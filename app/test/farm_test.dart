import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

/// Pesagem na fila, como a tela grava.
void _weigh(AppServices services, String animalId) => services.outbox.enqueue(
  kind: EventKind.weighing,
  subjectId: animalId,
  animalId: animalId,
  subjectLabel: 'Brinco',
  payload: {'weightKg': 300},
);

/// O que se lê no botão da fazenda, na tela que está à frente.
Finder _shown(String name) =>
    find.descendant(of: _key('farm-button'), matching: find.text(name));

Future<void> _settle() =>
    Future<void>.delayed(const Duration(milliseconds: 20));

List<String> _tags(AppServices services) => [
  for (final a in services.herd.animals) a.visualTagNumber,
];

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  for (final style in UiStyle.values) {
    testWidgets(
      '${style.name}: toca no nome, troca, e a fila fica onde nasceu',
      (tester) async {
        phone(tester);
        final api = FakeApi(['OPER'], farms: ['A', 'B']);
        final services = await appServices(api, style: style);
        addTearDown(services.dispose);
        await tester.pumpWidget(appWith(services, const AppShell()));
        await tester.pumpAndSettle();
        expect(_tags(services), ['10A']);

        api.offline = true;
        _weigh(services, 'animal-A');
        await tap(tester, _key('farm-button'));
        expect(find.text('Em qual fazenda você está?'), findsOneWidget);
        await tap(tester, _key('farm-farm-B'));
        expect(_shown('Fazenda B'), findsOneWidget);
        expect(_shown('Fazenda A'), findsNothing);
        // Sem cache da B e sem rede: nada da A aparece nela.
        expect(_tags(services), isEmpty);
        _weigh(services, 'animal-B');

        api.offline = false;
        api.requests.clear();
        await services.sync.sync();
        await services.herd.refresh();
        await tester.pumpAndSettle();
        expect(
          {for (final e in api.received) e['subjectId']: e['propertyId']},
          {'animal-A': 'farm-A', 'animal-B': 'farm-B'},
        );
        expect(_tags(services), ['10B']);
        for (final request in api.requests) {
          final path = request.url.path;
          if (path.endsWith('/properties')) continue;
          expect(request.headers['x-property-id'], 'farm-B', reason: path);
        }
        services.sync.stop();
      },
    );
  }

  testWidgets('uma fazenda só: nada muda na tela', (tester) async {
    for (final style in UiStyle.values) {
      phone(tester);
      final services = await appServices(FakeApi(['OPER']), style: style);
      await tester.pumpWidget(appWith(services, const AppShell()));
      await tester.pumpAndSettle();
      expect(_key('farm-button'), findsNothing, reason: style.name);
      expect(_key('settings-farm'), findsNothing);
      services.sync.stop();
      await tester.pumpWidget(const SizedBox());
      services.dispose();
    }
  });

  testWidgets('Ajustes também troca de fazenda', (tester) async {
    phone(tester);
    final services = await appServices(FakeApi(['OPER'], farms: ['A', 'B']));
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    await tap(tester, _key('guided-more'));
    await tap(tester, _key('more-action-settings'));
    expect(find.text('Fazenda A'), findsOneWidget);
    await tap(tester, _key('settings-farm'));
    await tap(tester, _key('farm-farm-B'));
    expect(services.auth.identity.propertyId, 'farm-B');
    expect(find.text('Fazenda B'), findsOneWidget);
    expect(find.text('Fazenda A'), findsNothing);
    services.sync.stop();
  });

  test('a escolha é da pessoa: volta ao abrir e ao entrar de novo', () async {
    final api = FakeApi(['OPER'], farms: ['A', 'B']);
    final first = await appServices(api);
    await _settle();
    await first.auth.chooseFarm(first.auth.farms.last);
    await first.logout();
    await first.login('pessoa@fazenda.test', 'senha');
    expect(first.auth.identity.propertyId, 'farm-B');

    final second = AppServices(session: first.auth, client: api.client);
    await second.auth.bootstrap();
    expect(second.auth.identity.propertyName, 'Fazenda B');
    first.sync.stop();
  });

  test('fazenda guardada saiu do acesso: abre na padrão sem travar', () async {
    final api = FakeApi(['OPER'], farms: ['A', 'B']);
    final services = await appServices(api);
    await _settle();
    await services.auth.chooseFarm(services.auth.farms.last);
    await _settle();

    api.farms = ['A'];
    await services.auth.bootstrap();
    await _settle();
    expect(services.auth.isAuthenticated, isTrue);
    expect(services.auth.identity.propertyId, 'farm-A');
    expect(_tags(services), ['10A']);
    services.sync.stop();
  });

  test('fazenda revogada com o app aberto: a fila não fica presa', () async {
    final api = FakeApi(['OPER'], farms: ['A', 'B']);
    final services = await appServices(api);
    await _settle();
    await services.auth.chooseFarm(services.auth.farms.last);
    await _settle();
    _weigh(services, 'animal-B');

    api.farms = ['A'];
    await services.sync.sync();
    await _settle();
    expect(services.auth.identity.propertyId, 'farm-A');
    await services.sync.sync();
    expect(api.received.single['subjectId'], 'animal-B');
    // O registro não é reescrito no aparelho: quem decide é a API.
    expect(api.received.single['propertyId'], 'farm-B');
    services.sync.stop();
  });

  test('resposta atrasada da fazenda anterior não entra na nova', () async {
    final api = FakeApi(['OPER'], farms: ['A', 'B']);
    final services = await appServices(api);
    await _settle();
    api
      ..holdFarm = 'A'
      ..holdAnimals = Completer<void>();
    final late = services.herd.refresh();
    await _settle();

    await services.auth.chooseFarm(services.auth.farms.last);
    await _settle();
    expect(_tags(services), ['10B']);
    api.holdAnimals!.complete();
    await late;
    await _settle();

    expect(_tags(services), ['10B']);
    final prefs = await SharedPreferences.getInstance();
    expect(
      prefs.getString('traceagro.herd-cache.v2.farm-B'),
      isNot(contains('10A')),
    );
    services.sync.stop();
  });

  test(
    'senha trocada derruba a sessão; a fila sobe quando entra de novo',
    () async {
      final api = FakeApi(['OPER']);
      final services = await appServices(api);
      await _settle();
      api.offline = true;
      _weigh(services, 'animal-A');
      await _settle();

      api
        ..offline = false
        ..expired = true;
      await services.sync.sync();
      await _settle();
      expect(services.auth.isAuthenticated, isFalse);
      expect(api.received, isEmpty);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('traceagro.outbox.v1'), contains('animal-A'));

      // Mesmo fechando o app, o registro continua no aparelho.
      final reopened = AppServices(client: api.client);
      await reopened.outbox.restore();
      expect(reopened.outbox.entries.single.state, SyncState.pendingSync);

      await services.login('pessoa@fazenda.test', 'senha-nova');
      await _settle();
      expect(api.received.single['subjectId'], 'animal-A');
      expect(services.outbox.entries.single.state, SyncState.acceptedByApi);
      services.sync.stop();
    },
  );
}
