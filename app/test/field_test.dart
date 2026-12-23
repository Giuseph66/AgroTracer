import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/field/device_links.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/background_send.dart';
import 'package:traceagro_app/core/sync/field_mail.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/core/widgets/number_pad.dart';
import 'package:traceagro_app/features/field/call_screen.dart';
import 'package:traceagro_app/features/field/field_screens.dart';
import 'package:traceagro_app/features/field/my_day_screen.dart';
import 'package:traceagro_app/features/notice/notice_screen.dart';
import 'package:traceagro_app/features/notice/notice_talk_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

/// Servidor de mentira só do que estas telas usam.
class _Server {
  bool offline = false;
  int status = 201;
  final posts = <(String, Map<String, Object?>)>[];
  List<Map<String, Object?>> contacts = [];

  late final client = MockClient((request) async {
    if (offline) throw http.ClientException('sem internet');
    final path = request.url.path;
    if (request.method == 'POST' && path.startsWith('/v1/notices/')) {
      posts.add((path, (jsonDecode(request.body) as Map).cast()));
      return http.Response('{}', status);
    }
    if (path == '/v1/field/contacts') {
      return http.Response(jsonEncode({'data': contacts}), 200);
    }
    return http.Response('{}', 404);
  });
}

final _opened = <Uri>[];

Future<AppServices> _services(
  _Server server, {
  List<String> roles = const ['OPER'],
  Here? here,
}) async {
  final session = await signedInSession(roles);
  final services = AppServices(
    session: session,
    voice: Voice(engine: RecordingVoice(), autoByDefault: false),
    client: server.client,
    locate: () async =>
        here ?? (lat: null, lon: null, accuracyM: null, problem: 'Sem GPS.'),
    openUri: (uri) async {
      _opened.add(uri);
      return true;
    },
  );
  addTearDown(services.dispose);
  await services.ui.init();
  await services.ui.setStyle(UiStyle.guided);
  services.outbox.setIdentity(session.identity);
  await seedHerd(
    services,
    paddocks: [
      {
        'id': 'p1',
        'name': 'Pasto da Represa',
        'areaHa': 10,
        'animalCount': 40,
        'alertCount': 0,
        'boundary': <Object>[],
        'version': 1,
      },
    ],
  );
  return services;
}

Future<void> _show(
  WidgetTester tester,
  AppServices services,
  Widget screen,
) async {
  phone(tester);
  await tester.pumpWidget(const SizedBox());
  await tester.pumpWidget(appWith(services, screen));
  await tester.pumpAndSettle();
}

Future<void> _next(WidgetTester tester) => tap(tester, _key('guided-next'));

Future<void> _digits(WidgetTester tester, String digits) async {
  for (final digit in digits.split('')) {
    await tap(tester, _key('pad-$digit'));
  }
}

const _reply = <String, Object?>{'body': 'Já vou'};

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    _opened.clear();
  });
  tearDown(UiStyle.standard.apply);

  test('resposta sem internet espera, sobe uma vez e com o mesmo id', () async {
    final server = _Server()..offline = true;
    final services = await _services(server);
    await services.mail.add(
      actorId: 'actor-1',
      noticeId: 'n1',
      path: 'replies',
      body: _reply,
    );
    await services.sync.sync();
    expect(services.mail.waiting('actor-1'), 1);
    final id = services.mail.of('actor-1').single.body['id'];

    // Guardada no aparelho: fechar o app não perde.
    final again = FieldMail();
    await again.restore();
    expect(again.of('actor-1').single.body['id'], id);

    server.offline = false;
    await Future.wait([services.sync.sync(), services.sync.sync()]);
    await services.sync.sync();
    expect(server.posts.single.$1, '/v1/notices/n1/replies');
    expect(server.posts.single.$2, {'id': id, 'body': 'Já vou'});
    expect(services.mail.of('actor-1'), isEmpty);
  });

  test('a de outra pessoa espera por ela; recusada fica à vista', () async {
    final server = _Server()..status = 403;
    final services = await _services(server);
    for (final actor in ['actor-2', 'actor-1']) {
      await services.mail.add(
        actorId: actor,
        noticeId: 'n1',
        path: 'replies',
        body: _reply,
      );
    }
    await services.sync.sync();
    await services.sync.sync();
    expect(server.posts, hasLength(1));
    expect(services.mail.of('actor-1').single.refused, 403);
    expect(services.mail.waiting('actor-2'), 1);
  });

  test('resposta a aviso que ainda não subiu vai depois dele', () async {
    final server = _Server();
    final services = await _services(server);
    final notice = services.outbox.enqueue(
      kind: EventKind.fieldNotice,
      subjectId: 'property-1',
      subjectType: 'PROPERTY',
      subjectLabel: 'Aviso',
      payload: {'kind': 'NO_WATER'},
    );
    await services.mail.add(
      actorId: 'actor-1',
      noticeId: notice.eventId,
      path: 'replies',
      body: _reply,
    );
    // O lote de eventos falha (404): o recado não passa na frente.
    await services.sync.sync();
    expect(server.posts, isEmpty);
    expect(services.mail.waiting('actor-1'), 1);
  });

  test('com o app fechado a resposta sai mesmo sem registro na fila', () async {
    final server = _Server();
    final box = FieldMail();
    await box.add(
      actorId: 'actor-1',
      noticeId: 'n1',
      path: 'replies',
      body: _reply,
    );
    final prefs = await SharedPreferences.getInstance();
    final before = prefs.getString('traceagro.field-mail.v1');
    final readOnly = FieldMail(readOnly: true);
    await readOnly.restore();
    await readOnly.flush(
      client: server.client,
      baseUrl: 'https://x',
      headers: const {},
      actorId: 'actor-1',
      waits: (_) => false,
    );
    expect(server.posts, hasLength(1));
    // Daqui não se regrava a fila.
    expect(prefs.getString('traceagro.field-mail.v1'), before);
    expect(await sendWithAppClosed(client: server.client), isTrue);
  });

  testWidgets('conversa: resposta pronta fica guardada sem internet', (
    tester,
  ) async {
    final server = _Server()..offline = true;
    final services = await _services(server);
    await _show(
      tester,
      services,
      const NoticeTalkScreen(
        noticeId: 'n1',
        title: 'Sem água',
        about: 'Pasto da Represa',
      ),
    );
    expect(find.textContaining('não sei o que já responderam'), findsOneWidget);
    await tap(tester, _key('talk-quick-Já vou'));
    await tap(tester, _key('talk-send'));
    expect(find.text('Você. Esperando internet.'), findsOneWidget);
    expect(services.mail.of('actor-1').single.body['body'], 'Já vou');
  });

  testWidgets('lugar do aviso: só vai se a pessoa tocar', (tester) async {
    final server = _Server()..offline = true;
    final services = await _services(
      server,
      here: (lat: -17.5, lon: -51.5, accuracyM: 8, problem: null),
    );
    for (final touch in [false, true]) {
      await _show(tester, services, NoticeScreen(key: ValueKey(touch)));
      await tap(tester, _key('notice-kind-OTHER'));
      await _next(tester);
      await _next(tester); // a foto é opcional
      if (touch) await tap(tester, _key('notice-place'));
      await _next(tester);
      expect(services.mail.of('actor-1'), hasLength(touch ? 1 : 0));
      await tester.pumpWidget(const SizedBox());
    }
    final place = services.mail.of('actor-1').single;
    expect(place.path, 'place');
    expect(place.body, {'lat': -17.5, 'lon': -51.5, 'accuracyM': 8});
    final notice = services.outbox.entries.first;
    expect(place.noticeId, notice.eventId);
    expect(notice.envelope.payload, {'kind': 'OTHER'});
  });

  // Regressão: dava para marcar "Bateu" com número diferente do cadastro, e a
  // API recusava depois.
  for (final (seen, wire, label) in const [
    ('38', 'MISSING', 'Faltou 2'),
    ('40', 'OK', 'Bateu'),
    ('41', 'EXTRA', 'Sobrou 1'),
  ]) {
    testWidgets('contar o pasto: $seen de 40 é "$label"', (tester) async {
      final services = await _services(_Server());
      await _show(tester, services, const CountScreen());
      await tap(tester, _key('field-paddock-p1'));
      await _next(tester);
      expect(
        tester.widget<FilledButton>(_key('guided-next')).onPressed,
        isNull,
      );
      await _digits(tester, seen);
      // Regressão: o número digitado não aparecia em lugar nenhum.
      expect(find.widgetWithText(NumberDisplay, seen), findsOneWidget);
      await _next(tester);
      expect(find.text(label), findsOneWidget);
      await _next(tester);
      final entry = services.outbox.entries.single;
      expect(entry.envelope.eventType, 'PADDOCK_COUNT');
      expect(entry.envelope.subjectType, 'PADDOCK');
      expect(entry.envelope.payload, {
        'paddockId': 'p1',
        'counted': int.parse(seen),
        'expected': 40,
        'result': wire,
      });
    });
  }

  testWidgets('ronda: o que está ruim vira aviso do campo', (tester) async {
    final services = await _services(_Server());
    await _show(tester, services, const RoundScreen());
    await tap(tester, _key('field-paddock-p1'));
    await _next(tester);
    for (final answer in ['water-BAD', 'trough-BAD', 'fence-GOOD']) {
      await tap(tester, _key('round-$answer'));
      await _next(tester);
    }
    await _next(tester);
    final sent = [
      for (final e
          in services.outbox.entries.toList()..sort(
            (a, b) =>
                a.envelope.deviceSequence.compareTo(b.envelope.deviceSequence),
          ))
        (e.envelope.eventType, e.envelope.payload),
    ];
    expect(sent.map((e) => e.$1), [
      'PADDOCK_ROUND',
      'FIELD_NOTICE',
      'FIELD_NOTICE',
    ]);
    expect(sent[0].$2, {
      'paddockId': 'p1',
      'water': 'BAD',
      'trough': 'BAD',
      'fence': 'GOOD',
    });
    expect(sent[1].$2, {'kind': 'NO_WATER', 'paddockId': 'p1'});
    expect(sent[2].$2, {
      'kind': 'OTHER',
      'paddockId': 'p1',
      'note': 'Cocho ruim na ronda',
    });
  });

  testWidgets('chuva de ontem, e o meu dia conta só o que é meu', (
    tester,
  ) async {
    final services = await _services(_Server());
    await _show(tester, services, const RainScreen());
    await _digits(tester, '12');
    expect(find.widgetWithText(NumberDisplay, '12'), findsOneWidget);
    await _next(tester);
    await tap(tester, _key('rain-day-1'));
    await _next(tester);
    final rain = services.outbox.entries.single.envelope;
    expect(rain.payload, {'mm': 12});
    expect(
      DateUtils.isSameDay(
        rain.occurredAt.toLocal(),
        DateTime.now().subtract(const Duration(days: 1)),
      ),
      isTrue,
    );

    for (final animal in ['a1', 'a2', 'a2']) {
      services.outbox.enqueue(
        kind: EventKind.weighing,
        subjectId: animal,
        animalId: animal,
        subjectLabel: 'Brinco $animal',
        payload: {'weightKg': 400},
      );
    }
    await _show(tester, services, const MyDayScreen());
    expect(find.text('Você pesou 2 animais'), findsOneWidget);
    expect(find.textContaining('vacinou'), findsNothing);
  });

  testWidgets('chamar: liga para o cadastrado e diz quem não tem telefone', (
    tester,
  ) async {
    final server = _Server()
      ..contacts = [
        {'name': 'Dona Ana', 'phone': '(62) 99999-0000'},
        {'name': 'Seu Bento', 'phone': null},
      ];
    final services = await _services(server);
    await _show(tester, services, const CallScreen());
    expect(find.text('Sem telefone cadastrado.'), findsOneWidget);
    await tap(tester, find.text('Ligar'));
    await tap(tester, find.text('Abrir WhatsApp'));
    expect(_opened.map((u) => u.toString()), [
      'tel:+5562999990000',
      'https://wa.me/5562999990000',
    ]);
    // Sem internet, o que já foi visto continua à mão.
    server.offline = true;
    await tester.pumpWidget(const SizedBox());
    await _show(tester, services, const CallScreen());
    expect(find.text('Dona Ana'), findsOneWidget);
  });
}
