import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/data/herd_repository.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/alerts/alerts_screen.dart';
import 'package:traceagro_app/features/death/death_screen.dart';
import 'package:traceagro_app/features/notice/notice_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

Map<String, Object?> _paddock(String id, String name) => {
  'id': id,
  'name': name,
  'areaHa': 10,
  'animalCount': 3,
  'alertCount': 0,
  'boundary': <Object>[],
  'version': 1,
};

Map<String, Object?> _notice(
  String id,
  String kind, {
  String? tag,
  String? paddock,
  String? note,
}) => {
  'id': id,
  'kind': kind,
  'note': note,
  'occurredAt': DateTime.now().toUtc().toIso8601String(),
  'reportedBy': 'Maria',
  'animalId': tag == null ? null : 'animal-$tag',
  'visualTagNumber': tag,
  'paddockId': null,
  'paddockName': paddock,
  'status': 'OPEN',
};

Future<AppServices> _open(
  WidgetTester tester, {
  List<String> roles = const ['OPER'],
  UiStyle style = UiStyle.guided,
  Size size = const Size(412, 915),
  TextScaler? textScaler,
  RecordingVoice? voice,
}) async {
  phone(tester, size);
  final services = await signedInServices(roles, style: style, voice: voice);
  addTearDown(services.dispose);
  await seedHerd(
    services,
    animals: [testAnimal('4127'), testAnimal('5000')],
    paddocks: [_paddock('p1', 'Pasto da Represa Grande de Cima')],
  );
  await tester.pumpWidget(
    appWith(services, const NoticeScreen(), textScaler: textScaler),
  );
  await tester.pumpAndSettle();
  return services;
}

Future<void> _next(WidgetTester tester) => tap(tester, _key('guided-next'));

Future<void> _pickAnimal(WidgetTester tester, String tag) async {
  for (final digit in tag.split('')) {
    await tap(tester, _key('pad-$digit'));
  }
  await tap(tester, _key('animal-row-animal-$tag'));
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  testWidgets('doente: pergunta o animal e avisa dele, sem mudar o animal', (
    tester,
  ) async {
    final services = await _open(tester);
    await tap(tester, _key('notice-kind-SICK'));
    await _next(tester);
    expect(tester.widget<FilledButton>(_key('guided-next')).onPressed, isNull);
    await _pickAnimal(tester, '4127');
    await _next(tester);
    await _next(tester);
    expect(find.textContaining('Não dá baixa no animal'), findsOneWidget);
    // Escrever é opção: sem tocar, não há campo nem teclado.
    expect(find.byType(TextField), findsNothing);
    await _next(tester);

    final entry = services.outbox.entries.single;
    expect(entry.kind, EventKind.fieldNotice);
    expect(entry.envelope.eventType, 'FIELD_NOTICE');
    expect(entry.envelope.subjectType, 'ANIMAL');
    expect(entry.envelope.subjectId, 'animal-4127');
    expect(entry.envelope.animalId, 'animal-4127');
    expect(entry.envelope.payload, {'kind': 'SICK'});
    expect(entry.subjectLabel, 'Brinco 4127');
    expect(services.herd.byId('animal-4127')!.status, LifecycleStatus.active);
    expect(find.text('Outro aviso'), findsOneWidget);
    expect(find.text('Registrar morte'), findsNothing);
  });

  testWidgets('"Não sei qual" e recado: aviso da propriedade', (tester) async {
    final services = await _open(tester);
    await tap(tester, _key('notice-kind-MISSING'));
    await _next(tester);
    await tap(tester, _key('notice-unknown-animal'));
    await _next(tester);
    await _next(tester);
    await tap(tester, _key('notice-write'));
    await tester.enterText(_key('notice-note'), '  perto da porteira  ');
    await _next(tester);

    final e = services.outbox.entries.single.envelope;
    expect(e.subjectType, 'PROPERTY');
    expect(e.subjectId, 'property-1');
    expect(e.propertyId, 'property-1');
    expect(e.animalId, isNull);
    expect(e.payload, {'kind': 'MISSING', 'note': 'perto da porteira'});
    expect(e.toJson().containsKey('animalId'), isFalse);
  });

  testWidgets('água: pergunta o pasto; trocar a figura não leva o animal', (
    tester,
  ) async {
    final services = await _open(tester);
    await tap(tester, _key('notice-kind-LOST_TAG'));
    await _next(tester);
    await _pickAnimal(tester, '5000');
    await tap(tester, _key('guided-back'));
    await tap(tester, _key('notice-kind-NO_WATER'));
    await _next(tester);
    expect(find.text('Em qual pasto?'), findsOneWidget);
    await tap(tester, _key('notice-paddock-p1'));
    await _next(tester);
    await _next(tester);
    await _next(tester);

    final e = services.outbox.entries.single.envelope;
    expect(e.payload, {'kind': 'NO_WATER', 'paddockId': 'p1'});
    expect(e.animalId, isNull);
    expect(e.subjectType, 'PROPERTY');
  });

  testWidgets('cerca sem saber o pasto e "outra coisa" sem segunda pergunta', (
    tester,
  ) async {
    var services = await _open(tester);
    await tap(tester, _key('notice-kind-BROKEN_FENCE'));
    await _next(tester);
    await tap(tester, _key('notice-unknown-paddock'));
    await _next(tester);
    await _next(tester);
    await _next(tester);
    expect(services.outbox.entries.single.envelope.payload, {
      'kind': 'BROKEN_FENCE',
    });

    await tap(tester, find.text('Outro aviso'));
    await tap(tester, _key('notice-kind-OTHER'));
    await _next(tester);
    expect(find.text('Quer tirar uma foto?'), findsOneWidget);
    await _next(tester);
    expect(find.text('Está certo?'), findsOneWidget);
    await _next(tester);
    expect(services.outbox.entries.first.envelope.payload, {'kind': 'OTHER'});
  });

  testWidgets('achei morto: quem registra morte ganha o caminho', (
    tester,
  ) async {
    final services = await _open(tester, roles: ['PROD']);
    await tap(tester, _key('notice-kind-FOUND_DEAD'));
    await _next(tester);
    await _pickAnimal(tester, '4127');
    await _next(tester);
    await _next(tester);
    await _next(tester);
    await tap(tester, find.text('Registrar morte'));
    expect(find.byType(DeathScreen), findsOneWidget);
    // Só o aviso foi gravado: a morte é outro registro, confirmado lá.
    expect(services.outbox.entries.single.kind, EventKind.fieldNotice);
  });

  testWidgets('achei morto: quem não registra morte só avisa', (tester) async {
    await _open(tester);
    await tap(tester, _key('notice-kind-FOUND_DEAD'));
    await _next(tester);
    await tap(tester, _key('notice-unknown-animal'));
    await _next(tester);
    await _next(tester);
    await _next(tester);
    expect(find.text('Registrar morte'), findsNothing);
  });

  testWidgets('quem só dirige não avisa por aqui', (tester) async {
    await _open(tester, roles: ['TRAN']);
    expect(find.text('Não dá para avisar'), findsOneWidget);
  });

  testWidgets('aviso sem animal sobrevive a reabrir o app', (tester) async {
    final services = await _open(tester);
    await tap(tester, _key('notice-kind-OTHER'));
    await _next(tester);
    await _next(tester);
    await _next(tester);
    final sent = services.outbox.entries.single;
    await services.outbox.flush();
    await services.outbox.restore();
    final back = services.outbox.entries.single;
    expect(back.kind, EventKind.fieldNotice);
    expect(back.envelope.subjectType, 'PROPERTY');
    expect(back.envelope.payloadHash, sent.envelope.payloadHash);
    expect(jsonEncode(back.envelope.toJson()), isNot(contains('animalId')));
  });

  for (final style in UiStyle.values) {
    testWidgets('cabe em 360×640 com letra grande (${style.name})', (
      tester,
    ) async {
      await _open(
        tester,
        style: style,
        size: const Size(360, 640),
        textScaler: const TextScaler.linear(1.8),
      );
      expect(tester.takeException(), isNull);
      await tap(tester, _key('notice-kind-NO_WATER'));
      await _next(tester);
      expect(tester.takeException(), isNull);
      await tap(tester, _key('notice-unknown-paddock'));
      await _next(tester);
      expect(tester.takeException(), isNull);
      await _next(tester);
      await tap(tester, _key('notice-write'));
      expect(tester.takeException(), isNull);
    });
  }

  group('Avisos', () {
    Future<AppServices> alerts(
      WidgetTester tester,
      FakeApi api, {
      TextScaler? textScaler,
      Size size = const Size(412, 1400),
    }) async {
      phone(tester, size);
      final services = await appServices(api);
      addTearDown(services.dispose);
      await tester.pumpWidget(
        appWith(services, const AlertsScreen(), textScaler: textScaler),
      );
      await tester.pumpAndSettle();
      return services;
    }

    testWidgets('mostra os em aberto, o urgente antes, só leitura', (
      tester,
    ) async {
      final api = FakeApi(['OPER'])
        ..notices = [
          _notice('n1', 'BROKEN_FENCE', paddock: 'Recria 12'),
          _notice('n2', 'SICK', tag: '4127', note: 'mancando'),
        ];
      final services = await alerts(tester, api);
      expect(find.text('Veja os avisos'), findsOneWidget);
      final sick = find.textContaining('Animal doente');
      final fence = find.textContaining('Cerca caída');
      expect(find.textContaining('Brinco 4127'), findsOneWidget);
      expect(find.textContaining('mancando'), findsOneWidget);
      expect(tester.getTopLeft(sick).dy, lessThan(tester.getTopLeft(fence).dy));
      // Só leitura da lista: o único botão leva à conversa.
      expect(find.byType(FilledButton), findsNWidgets(2));
      expect(find.text('Abrir conversa'), findsNWidgets(2));
      services.sync.stop();
    });

    testWidgets('quem avisou vê que viram, responderam e resolveram', (
      tester,
    ) async {
      final now = DateTime.now().toUtc().toIso8601String();
      Map<String, Object?> mine(String id, Map<String, Object?> after) => {
        ..._notice(id, 'SICK', tag: id),
        'reportedById': 'actor-1',
        ...after,
      };
      final api = FakeApi(['OPER'])
        ..notices = [_notice('12', 'SICK', tag: '12')]
        ..myNotices = [
          mine('11', {'seenAt': now}),
          mine('12', {
            'seenAt': now,
            'talk': [
              {
                'authorId': 'actor-2',
                'author': 'Maria',
                'body': 'Vou aí',
                'createdAt': now,
              },
              {
                'authorId': 'actor-1',
                'author': 'Eu',
                'body': 'Tá bom',
                'createdAt': now,
              },
            ],
          }),
          mine('13', {
            'resolvedAt': now,
            'resolvedBy': 'Maria',
            'resolutionNote': 'Remédio dado',
          }),
          mine('14', {
            'resolvedAt': DateTime.now()
                .subtract(const Duration(days: 30))
                .toUtc()
                .toIso8601String(),
          }),
          mine('15', const {}),
        ];
      final services = await alerts(tester, api, size: const Size(412, 2400));
      services.sync.stop();
      expect(find.textContaining('Já viram seu aviso'), findsOneWidget);
      expect(find.textContaining('Responderam seu aviso'), findsOneWidget);
      expect(find.textContaining('"Vou aí"'), findsOneWidget);
      expect(find.textContaining('Resolveram seu aviso'), findsOneWidget);
      expect(find.textContaining('Remédio dado'), findsOneWidget);
      // O aviso com resposta não se repete como aviso em aberto.
      expect(find.textContaining('Brinco 12'), findsOneWidget);
      // Resolvido há um mês e aviso sem novidade não aparecem.
      expect(find.textContaining('Brinco 14'), findsNothing);
      expect(find.textContaining('Brinco 15'), findsNothing);

      // Sem internet, o que já se sabia continua na tela.
      api.offline = true;
      services.herd.resetSession();
      await services.herd.restoreCache();
      await services.herd.refresh();
      await tester.pumpAndSettle();
      expect(find.textContaining('"Vou aí"'), findsOneWidget);

      // Outra pessoa no mesmo aparelho não lê a conversa.
      final other = HerdRepository(
        api: services.api,
        propertyIdProvider: () => services.herd.propertyId,
        actorIdProvider: () => 'outra-pessoa',
      );
      await other.restoreCache();
      expect(other.myNotices, isEmpty);
    });

    testWidgets('a lista de quem avisou não segura os avisos em aberto', (
      tester,
    ) async {
      final api = FakeApi(['OPER']);
      final services = await alerts(tester, api);
      services.sync.stop();
      api
        ..notices = [_notice('n1', 'SICK', tag: '4127')]
        ..holdMine = Completer<void>();
      final reading = services.herd.refreshNotices();
      await tester.pumpAndSettle();
      expect(find.textContaining('Brinco 4127'), findsOneWidget);
      expect(services.herd.noticesLoading, isFalse);
      api.holdMine!.complete();
      await reading;
      await tester.pumpAndSettle();
    });

    testWidgets('se só a minha lista falha, não diz que está tudo certo', (
      tester,
    ) async {
      final api = FakeApi(['OPER'])..failMine = true;
      final services = await alerts(tester, api);
      services.sync.stop();
      await services.herd.refresh();
      await tester.pumpAndSettle();
      expect(find.textContaining('pode ter aviso novo'), findsOneWidget);
      expect(find.text('Nenhum aviso agora.'), findsNothing);
    });

    testWidgets('minha lista estragada no aparelho não apaga o rebanho', (
      tester,
    ) async {
      final services = await alerts(tester, FakeApi(['OPER']));
      services.sync.stop();
      await services.herd.refresh();
      final count = services.herd.animals.length;
      expect(count, greaterThan(0));
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        'traceagro.my-notices.v1.${services.auth.identity.actorId}.'
            '${services.herd.propertyId}',
        '{estragado',
      );
      services.herd.resetSession();
      await services.herd.restoreCache();
      expect(services.herd.animals, hasLength(count));
    });

    testWidgets('sem internet mostra o guardado e diz que pode ter mais', (
      tester,
    ) async {
      final api = FakeApi(['OPER'])
        ..notices = [_notice('n1', 'NO_WATER', paddock: 'Recria 12')];
      final services = await alerts(tester, api);
      services.sync.stop();
      api.offline = true;
      services.herd.resetSession();
      await services.herd.restoreCache();
      await services.herd.refresh();
      await tester.pumpAndSettle();
      expect(find.textContaining('Falta água'), findsOneWidget);
      expect(find.textContaining('pode ter aviso novo'), findsOneWidget);
    });

    testWidgets('nunca baixados não é o mesmo que nenhum', (tester) async {
      phone(tester);
      final services = await signedInServices(['OPER'], style: UiStyle.guided);
      addTearDown(services.dispose);
      await seedHerd(services, animals: [testAnimal('4127')], notices: null);
      await tester.pumpWidget(appWith(services, const AlertsScreen()));
      await tester.pumpAndSettle();
      expect(find.text('Tudo certo'), findsNothing);
      expect(find.text('Ainda não sei'), findsOneWidget);
      // Falha do servidor não é falta de internet.
      expect(find.textContaining('internet'), findsNothing);
      expect(find.text('Tentar de novo'), findsOneWidget);
    });

    testWidgets('baixados e vazios: tudo certo', (tester) async {
      final api = FakeApi(['OPER']);
      final services = await alerts(tester, api);
      expect(find.text('Tudo certo'), findsOneWidget);
      expect(find.textContaining('Nenhum aviso agora'), findsOneWidget);
      services.sync.stop();
    });

    testWidgets('o aviso feito aqui e não enviado aparece como esperando', (
      tester,
    ) async {
      final api = FakeApi(['OPER']);
      final services = await alerts(tester, api);
      services.sync.stop();
      services.outbox.enqueue(
        kind: EventKind.fieldNotice,
        subjectId: services.outbox.identity.propertyId,
        subjectType: 'PROPERTY',
        subjectLabel: 'Falta água',
        payload: {'kind': 'NO_WATER'},
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('esperando internet'), findsOneWidget);
    });

    testWidgets('cabe em 360×640 com letra grande', (tester) async {
      final api = FakeApi(['OPER'])
        ..notices = [
          _notice(
            'n1',
            'FOUND_DEAD',
            tag: '4127',
            note: 'caído perto do cocho de sal do pasto de cima',
          ),
        ];
      final services = await alerts(
        tester,
        api,
        size: const Size(360, 640),
        textScaler: const TextScaler.linear(1.8),
      );
      expect(tester.takeException(), isNull);
      services.sync.stop();
    });
  });
}
