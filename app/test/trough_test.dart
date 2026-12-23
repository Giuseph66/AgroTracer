import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/canonical.dart';
import 'package:traceagro_app/core/sync/outbox.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/sync/entry_words.dart';
import 'package:traceagro_app/features/trough/trough_data.dart';
import 'package:traceagro_app/features/trough/trough_screen.dart';

import 'support/fake_api.dart' show FakeApi, appServices, phone, tap;
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

Future<AppServices> _farm(
  WidgetTester tester, {
  UiStyle style = UiStyle.guided,
  List<String> roles = const ['OPER'],
  RecordingVoice? voice,
}) async {
  phone(tester);
  final services = await signedInServices(roles, style: style, voice: voice);
  addTearDown(services.dispose);
  await services.voice.init();
  await seedHerd(
    services,
    animals: [
      testAnimal('1', paddockId: 'p1'),
      testAnimal('2', paddockId: 'p3'),
    ],
    paddocks: [
      {'id': 'p1', 'name': 'Curral 1'},
      {'id': 'p2', 'name': 'Vazio'},
      {'id': 'p3', 'name': 'Curral 3'},
    ],
  );
  await tester.pumpWidget(appWith(services, const TroughScreen()));
  await tester.pumpAndSettle();
  return services;
}

/// Da nota até gravar, sem dizer a quantidade.
Future<void> _grade(WidgetTester tester, String score, {String kg = ''}) async {
  await tap(tester, _key('trough-score-$score'));
  await tap(tester, _key('guided-next'));
  for (final digit in kg.split('')) {
    await tap(tester, _key('pad-$digit'));
  }
  await tap(tester, _key('guided-next'));
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({Voice.storageKey: true}));
  tearDown(UiStyle.standard.apply);

  for (final style in UiStyle.values) {
    testWidgets('${style.name}: sem internet grava e oferece o próximo pasto', (
      tester,
    ) async {
      final voice = RecordingVoice();
      final services = await _farm(tester, style: style, voice: voice);
      // Pasto sem gado não entra na conta da ronda.
      expect(find.text('0 de 2 lidos hoje.'), findsOneWidget);

      await tap(tester, _key('trough-paddock-p1'));
      await tap(tester, _key('guided-next'));
      await _grade(tester, '0.5', kg: '1250,5');

      final moment = TroughMoment.at(DateTime.now());
      expect(find.text('Hoje ${moment.words}'), findsOneWidget);
      expect(voice.spoken.last, contains('Curral 1, ${moment.words}'));
      expect(voice.spoken.last, contains('Nota 0,5: Limpo'));
      expect(voice.spoken.last, contains('1250,5 quilos'));
      await tap(tester, _key('guided-next'));

      final entry = services.outbox.entries.single;
      expect(entry.kind, EventKind.troughReading);
      final json = entry.envelope.toJson();
      expect(json['subjectType'], 'PADDOCK');
      expect(json['subjectId'], 'p1');
      expect(json.containsKey('animalId'), isFalse);
      expect(json['payload'], {
        'paddockId': 'p1',
        'score': 0.5,
        'meaning': 'Limpo, menos de 2% de sobra',
        'adjustPct': 0,
        'moment': moment.wireName,
        'offeredKg': 1250.5,
      });
      expect(json['payloadHash'], payloadHash(json['payload']));

      // A fila anda: o próximo com gado, pulando o vazio, já escolhido.
      await tap(tester, find.text('Ler Curral 3'));
      expect(find.text('Como está o cocho?'), findsOneWidget);
      expect(find.text('Curral 3'), findsOneWidget);
      await tap(tester, _key('trough-other'));
      expect(find.text('Qual pasto?'), findsOneWidget);
      expect(find.text('1 de 2 lidos hoje.'), findsOneWidget);
      expect(find.textContaining('Nota 0,5'), findsOneWidget);
    });
  }

  // A API só aceita número ou ausência: nulo volta como ERR-COC-001.
  testWidgets('nota sem mudança de trato e sem quantidade não manda nulo', (
    tester,
  ) async {
    final services = await _farm(tester);
    await tap(tester, _key('trough-paddock-p3'));
    await tap(tester, _key('guided-next'));
    await _grade(tester, '3');
    expect(find.text('Não mexa no trato. Confira a leitura.'), findsOneWidget);
    await tap(tester, _key('guided-next'));
    expect(services.outbox.entries.single.envelope.payload.keys, {
      'paddockId',
      'score',
      'meaning',
      'moment',
    });
    // Depois do último da lista, volta ao começo.
    expect(find.text('Ler Curral 1'), findsOneWidget);
  });

  testWidgets('escala da fazenda e leituras do servidor, e depois sem rede', (
    tester,
  ) async {
    phone(tester);
    final moment = TroughMoment.at(DateTime.now());
    final api = FakeApi(['OPER'])
      ..objects['/settings'] = {
        'values': {
          'trough.scale': [
            {'score': 0, 'label': 'Vazio', 'adjustPct': 10},
            {'score': 2.5, 'label': 'Meio cheio', 'adjustPct': -15},
            {'score': 2.3, 'label': 'Nota que a API recusa', 'adjustPct': 0},
          ],
        },
        'canEdit': false,
      }
      ..objects['/trough/today'] = {
        'paddocks': [
          {
            'id': 'p1',
            'today': {
              moment.wireName: {'score': '2.5'},
            },
          },
          {'id': 'p2', 'today': <String, Object?>{}},
        ],
      };
    final services = await appServices(api);
    addTearDown(services.dispose);
    final board = await TroughReader(services).fetch();
    expect([for (final g in board.scale) g.label], ['Vazio', 'Meio cheio']);
    final now = DateTime.now();
    expect(board.today(const [], 'farm-A', now), {
      'p1': {moment.wireName: 2.5},
    });
    // Ontem não é hoje.
    expect(
      board.today(const [], 'farm-A', now.add(const Duration(days: 1))),
      isEmpty,
    );

    api.offline = true;
    final again = await TroughReader(services).fetch();
    expect(again.scale.last.label, 'Meio cheio');
    expect(again.today(const [], 'farm-A', now), hasLength(1));
    services.sync.stop();
  });

  testWidgets('API antiga, sem as rotas: vale o padrão', (tester) async {
    final api = FakeApi(['OPER']);
    final services = await appServices(api);
    addTearDown(services.dispose);
    final board = await TroughReader(services).fetch();
    expect(board.scale, defaultTroughScale);
    expect(board.server, isEmpty);
    services.sync.stop();
  });

  test('a mesma leitura no servidor e na fila conta uma vez; recusada não '
      'conta', () {
    final now = DateTime.now();
    OutboxEntry entry(Outbox box, String paddock, num score) => box.enqueue(
      kind: EventKind.troughReading,
      subjectId: paddock,
      subjectType: 'PADDOCK',
      subjectLabel: 'Cocho',
      payload: {'score': score, 'moment': 'MORNING'},
    );
    final box = Outbox();
    addTearDown(box.dispose);
    final farm = box.identity.propertyId;
    entry(box, 'p1', 1);
    entry(box, 'p1', 2);
    final bad = entry(box, 'p2', 1);
    box.applyVerdict(bad.eventId, state: SyncState.rejectedByApi);
    final board = TroughBoard(
      day: '${now.year}-${now.month}-${now.day}',
      server: const {
        'p1': {'MORNING': 1},
      },
    );
    expect(board.today(box.entries, farm, now), {
      'p1': {'MORNING': 2},
    });
    expect(board.today(box.entries, 'outra', now), {
      'p1': {'MORNING': 1},
    });
    expect(kindIcon(bad.kind), isNot(kindIcon(EventKind.registerAnimal)));
  });

  testWidgets('sem pasto no aparelho diz por quê', (tester) async {
    phone(tester);
    final services = await signedInServices(['VETE'], style: UiStyle.guided);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const TroughScreen()));
    await tester.pumpAndSettle();
    expect(find.text('Os pastos não chegaram'), findsOneWidget);
  });
}
