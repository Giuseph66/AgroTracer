import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/sync/outbox.dart';
import 'package:traceagro_app/core/sync/sync_service.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/animal_finder.dart';
import 'package:traceagro_app/data/api_client.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/birth/birth_screen.dart';
import 'package:traceagro_app/features/sync/entry_words.dart';
import 'package:traceagro_app/features/vaccination/vaccination_screen.dart';

import 'support/test_session.dart';

const _first = '982000111111111';
const _second = '964000222222222';

/// Servidor de fila que responde 500 quando o lote traz o registro [poison].
MockClient _server(String? Function() poison, List<List<String>> sent) =>
    MockClient((request) async {
      if (!request.url.path.endsWith('/sync/batches')) {
        return http.Response('{}', 200);
      }
      final events = ((jsonDecode(request.body) as Map)['events'] as List)
          .cast<Map<String, Object?>>();
      final ids = [for (final e in events) e['eventId'] as String];
      sent.add(ids);
      if (ids.contains(poison())) return http.Response('erro', 500);
      return http.Response(
        jsonEncode({
          'results': [
            for (final id in ids) {'eventId': id, 'status': 'ACCEPTED'},
          ],
        }),
        201,
      );
    });

OutboxEntry _weigh(Outbox outbox, String animal) => outbox.enqueue(
  kind: EventKind.weighing,
  subjectId: animal,
  animalId: animal,
  subjectLabel: 'Brinco $animal',
  payload: {'weightKg': 300.0},
);

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  group('brinco com dois chips', () {
    test('a API e a cópia local guardam o segundo chip', () async {
      final services = await signedInServices(['OPER']);
      addTearDown(services.dispose);
      final api = ApiClient(
        baseUrl: 'https://x.test',
        client: MockClient(
          (_) async => http.Response(
            jsonEncode({
              'data': [
                {
                  'animalId': 'a1',
                  'visualTagNumber': '10',
                  'rfidCode': _first,
                  'secondaryRfidCode': _second,
                },
                {'animalId': 'a2', 'visualTagNumber': '11'},
              ],
            }),
            200,
          ),
        ),
      );
      final animals = await api.animals('property-1');
      expect(animals.first.hasChip(_first), isTrue);
      expect(animals.first.hasChip(_second), isTrue);
      expect(animals.last.secondaryRfidCode, isNull);
      expect(animals.last.hasChip(''), isFalse);

      // Animal guardado antes desta versão não tem o campo.
      await seedHerd(
        services,
        animals: [
          testAnimal('10', rfid: _first),
          {...testAnimal('11'), 'secondaryRfidCode': _second},
        ],
      );
      expect(services.herd.byRfid(_first)!.secondaryRfidCode, isNull);
      expect(services.herd.byRfid(_second)!.visualTagNumber, '11');
      services.herd.applyLocalWeighing('animal-11', 250);
      expect(services.herd.byRfid(_second)!.lastWeightKg, 250);
    });

    testWidgets('o leitor acha o mesmo animal pelos dois chips', (
      tester,
    ) async {
      final services = await signedInServices(['OPER']);
      addTearDown(services.dispose);
      await seedHerd(
        services,
        animals: [
          {...testAnimal('10', rfid: _first), 'secondaryRfidCode': _second},
        ],
      );
      final found = <String>[];
      final unknown = <String>[];
      await tester.pumpWidget(
        appWith(
          services,
          Scaffold(
            body: SingleChildScrollView(
              child: AnimalFinder(
                onFound: (a) => found.add(a.animalId),
                onUnknownRfid: unknown.add,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final state = tester.state(find.byType(AnimalFinder)) as dynamic;
      state.onRfidScan(_first);
      state.onRfidScan(_second);
      expect(found, ['animal-10', 'animal-10']);
      expect(unknown, isEmpty);
    });
  });

  testWidgets('vacinar vários: os dois chips são um animal só', (tester) async {
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final services = await signedInServices(['TECN'], style: UiStyle.guided);
    addTearDown(services.dispose);
    await seedHerd(
      services,
      animals: [
        {...testAnimal('10', rfid: _first), 'secondaryRfidCode': _second},
      ],
      vetProducts: [
        {'code': 'VAC', 'name': 'Vacina'},
      ],
    );
    await tester.pumpWidget(appWith(services, const VaccinationScreen()));
    await tester.pumpAndSettle();
    for (final key in ['vac-product-VAC', 'guided-next', 'vac-mode-several']) {
      await tester.tap(find.byKey(ValueKey(key)));
      await tester.pumpAndSettle();
    }
    for (final chip in [_first, _second]) {
      // A peça de busca é outra depois de cada animal.
      (tester.state(find.byType(AnimalFinder)) as dynamic).onRfidScan(chip);
      await tester.pumpAndSettle();
    }
    expect(find.text('1 animal'), findsOneWidget);
    expect(find.text('2 animais'), findsNothing);
  });

  test('CLOSED é "Saiu da fazenda" e não entra em manejo', () {
    expect(LifecycleStatus.closed.label, 'Saiu da fazenda');
    const gone = Animal(
      animalId: 'a',
      visualTagNumber: '1',
      rfidCode: '',
      sex: 'F',
      breed: '',
      lot: '',
      status: LifecycleStatus.closed,
      lastWeightKg: 0,
      gmdKgDay: 0,
    );
    expect(gone.isOnFarm, isFalse);
  });

  test('recusas novas têm frase própria e o que fazer', () {
    final outbox = Outbox();
    final entry = _weigh(outbox, 'a1');
    for (final code in [
      'ERR-MOV-007',
      'ERR-MOV-008',
      'ERR-MOV-009',
      'ERR-MOV-010',
      'ERR-GTA-001',
      'ERR-REP-001',
      'ERR-SAN-004',
      'ERR-IDF-002',
      'ERR-ANI-009',
      'ERR-SAN-006',
      'ERR-FRI-002',
    ]) {
      entry.errorCode = code;
      final words = explainRefusal(entry);
      expect(
        words.why,
        isNot('O sistema não aceitou este registro.'),
        reason: code,
      );
      expect(words.todo, isNotEmpty, reason: code);
    }
  });

  test('todo tipo novo do histórico tem nome, nunca o código', () {
    for (final wire in [
      'SHIPMENT_CANCELLED',
      'SHIPMENT_CHECKPOINT',
      'BODY_SCORE',
      'DIET_CHANGE',
      'DOCUMENT_ATTACHED',
      'EXAM',
      'CORRECT_REGISTRATION',
      'CARCASS_CREATED',
      'INSEMINATION',
      'BREEDING',
      'PREGNANCY_CHECK',
      'SLAUGHTER',
    ]) {
      final kind = EventKind.fromWire(wire);
      expect(kind, isNotNull, reason: wire);
      expect(kindWord(kind!), isNot(contains('_')), reason: wire);
    }
  });

  testWidgets('nascimento só aceita fêmea como mãe', (tester) async {
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final services = await signedInServices(['PROD'], style: UiStyle.guided);
    addTearDown(services.dispose);
    await seedHerd(
      services,
      animals: [
        testAnimal('10', sex: 'M'),
        testAnimal('20'),
      ],
    );
    await tester.pumpWidget(
      appWith(services, BirthScreen(mother: services.herd.byId('animal-10'))),
    );
    await tester.pumpAndSettle();
    expect(find.text('Quem é a mãe?'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('pad-1')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('pad-0')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('animal-row-animal-10')), findsNothing);
    expect(find.textContaining('não serve'), findsOneWidget);
  });

  group('um registro que o servidor não processa não trava a fila', () {
    test('os outros sobem e ele continua esperando', () async {
      final outbox = Outbox();
      final entries = [for (var i = 1; i <= 5; i++) _weigh(outbox, 'a$i')];
      final poison = entries[2].eventId;
      final sent = <List<String>>[];
      final sync = SyncService(
        outbox: outbox,
        baseUrl: 'https://x.test',
        client: _server(() => poison, sent),
      );
      await sync.sync();

      for (final e in entries) {
        expect(
          e.state,
          e.eventId == poison ? SyncState.pendingSync : SyncState.acceptedByApi,
        );
      }
      // Depois de arrumado no servidor, ele sobe sozinho.
      final fixed = SyncService(
        outbox: outbox,
        baseUrl: 'https://x.test',
        client: _server(() => null, sent),
      );
      await fixed.sync();
      expect(entries[2].state, SyncState.acceptedByApi);
    });

    test('quem depende de um cadastro travado espera junto', () async {
      final outbox = Outbox();
      final register = outbox.enqueue(
        kind: EventKind.registerAnimal,
        subjectId: 'calf-1',
        animalId: 'calf-1',
        subjectLabel: 'Brinco 9',
        payload: {'sex': 'F'},
      );
      final other = _weigh(outbox, 'a1');
      final weight = _weigh(outbox, 'calf-1');
      final sent = <List<String>>[];
      final sync = SyncService(
        outbox: outbox,
        baseUrl: 'https://x.test',
        client: _server(() => register.eventId, sent),
      );
      await sync.sync();

      expect(other.state, SyncState.acceptedByApi);
      expect(register.state, SyncState.pendingSync);
      expect(weight.state, SyncState.pendingSync);
      // Só foi junto no lote inteiro; nunca sem o cadastro.
      expect(
        sent
            .skip(1)
            .where((ids) => ids.contains(weight.eventId))
            .where((ids) => !ids.contains(register.eventId)),
        isEmpty,
      );
    });

    test('servidor fora do ar: nada se parte e nada se perde', () async {
      final outbox = Outbox();
      final entries = [_weigh(outbox, 'a1'), _weigh(outbox, 'a2')];
      var posts = 0;
      final sync = SyncService(
        outbox: outbox,
        baseUrl: 'https://x.test',
        client: MockClient((request) async {
          if (request.method == 'POST') posts++;
          return http.Response('fora', 500);
        }),
      );
      await sync.sync();
      expect(posts, 1);
      expect(entries.map((e) => e.state), everyElement(SyncState.pendingSync));
    });
  });
}
