import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/background_send.dart';
import 'package:traceagro_app/core/sync/field_mail.dart';
import 'package:traceagro_app/core/sync/outbox.dart';
import 'package:traceagro_app/core/sync/sync_service.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/notice/notice_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

/// A câmera é o canal nativo de mentira; a foto é um arquivo de verdade.
const _channel = MethodChannel('soberano/camera');

/// PNG de um ponto: o teste só precisa de bytes que a tela desenhe.
final _image = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
);

late Directory _folder;
var _shots = 0;

File _file() =>
    File('${_folder.path}/foto-${_shots++}.jpg')..writeAsBytesSync(_image);

void _camera(Future<Object?> Function() take) =>
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(_channel, (call) => take());

Finder _key(String name) => find.byKey(ValueKey(name));

Future<void> _next(WidgetTester tester) => tap(tester, _key('guided-next'));

Future<AppServices> _open(WidgetTester tester, {double textScale = 1}) async {
  phone(tester, const Size(360, 640));
  final services = await signedInServices(['OPER'], style: UiStyle.guided);
  addTearDown(services.dispose);
  await seedHerd(services);
  await tester.pumpWidget(
    appWith(
      services,
      const NoticeScreen(),
      textScaler: TextScaler.linear(textScale),
    ),
  );
  await tester.pumpAndSettle();
  await tap(tester, _key('notice-kind-OTHER'));
  await _next(tester);
  return services;
}

/// Uma fila com uma foto e uma resposta do mesmo aviso, contra um servidor que
/// responde o que o teste mandar.
class _Queue {
  _Queue({this.readOnly = false});

  final bool readOnly;
  final sent = <http.Request>[];
  int status = 200;
  bool offline = false;
  bool waiting = false;
  late final mail = FieldMail(readOnly: readOnly);
  late final client = MockClient((request) async {
    if (offline) throw http.ClientException('sem rede');
    sent.add(request);
    return http.Response(
      '{}',
      request.url.path.endsWith('photo') ? status : 201,
    );
  });

  Future<void> add(File photo, {String notice = 'n1'}) => mail.add(
    actorId: 'actor-1',
    noticeId: notice,
    path: 'photo',
    body: {'file': photo.path},
  );

  Future<void> flush({bool photos = true, bool force = false}) => mail.flush(
    force: force,
    client: client,
    baseUrl: 'https://base.traceagro.test',
    headers: const {},
    actorId: 'actor-1',
    photos: photos,
    waits: (_) => waiting,
  );
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    _folder = Directory.systemTemp.createTempSync('foto');
  });
  tearDown(() {
    UiStyle.standard.apply();
    _folder.deleteSync(recursive: true);
  });

  testWidgets('tirar foto é opcional e vai para a fila do aviso', (
    tester,
  ) async {
    final shot = _file();
    _camera(() async => shot.path);
    final services = await _open(tester, textScale: 1.8);
    expect(find.text('Quer tirar uma foto?'), findsOneWidget);
    await tap(tester, _key('notice-photo'));
    expect(_key('notice-photo-preview'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await _next(tester);
    expect(find.text('A foto vai junto do aviso.'), findsOneWidget);
    await _next(tester);

    final notice = services.outbox.entries.single.envelope;
    expect(notice.payload, {'kind': 'OTHER'});
    final item = services.mail.of(services.outbox.identity.actorId).single;
    expect((item.path, item.noticeId), ('photo', notice.eventId));
    expect(item.body, {'file': shot.path});
    expect(shot.existsSync(), isTrue);
  });

  testWidgets('voltar sem tirar, tirar de novo, remover e desistir', (
    tester,
  ) async {
    String? path;
    _camera(() async => path);
    final services = await _open(tester);
    await tap(tester, _key('notice-photo'));
    expect(_key('notice-photo-preview'), findsNothing);

    final first = _file(), second = _file(), third = _file();
    path = first.path;
    await tap(tester, _key('notice-photo'));
    path = second.path;
    await tap(tester, _key('notice-photo'));
    expect(first.existsSync(), isFalse);
    await tap(tester, _key('notice-photo-remove'));
    expect(second.existsSync(), isFalse);

    path = third.path;
    await tap(tester, _key('notice-photo'));
    // Saiu sem mandar: o arquivo não fica no aparelho.
    await tester.pumpWidget(const SizedBox());
    expect(third.existsSync(), isFalse);
    expect(services.mail.of(services.outbox.identity.actorId), isEmpty);
  });

  testWidgets('câmera que não abre é dita, e o aviso segue', (tester) async {
    _camera(() => throw PlatformException(code: 'no-camera'));
    final services = await _open(tester);
    await tap(tester, _key('notice-photo'));
    expect(find.text('Não consegui abrir a câmera.'), findsOneWidget);
    await _next(tester);
    await _next(tester);
    expect(services.outbox.entries, hasLength(1));
    expect(services.mail.of(services.outbox.identity.actorId), isEmpty);
  });

  test('espera o aviso e a internet, sobe os bytes uma vez e apaga', () async {
    final queue = _Queue()..waiting = true;
    final photo = _file();
    await queue.add(photo);
    await queue.flush();
    expect(queue.sent, isEmpty);

    queue
      ..waiting = false
      ..offline = true;
    await queue.flush();
    // Na fila dos textos a foto não entra.
    queue.offline = false;
    await queue.flush(photos: false);
    expect(queue.sent, isEmpty);
    expect(photo.existsSync(), isTrue);

    // Depois de cair a rede a volta automática espera; o toque em Enviar não.
    await queue.flush(force: true);
    await queue.flush();
    final request = queue.sent.single;
    expect(request.url.path, '/v1/notices/n1/photo');
    expect(request.headers['content-type'], 'application/octet-stream');
    expect(request.bodyBytes, _image);
    expect(photo.existsSync(), isFalse);
    expect(queue.mail.waiting('actor-1'), 0);
  });

  test('foto recusada fica marcada e não segura a seguinte', () async {
    for (final status in [413, 415]) {
      SharedPreferences.setMockInitialValues({});
      final queue = _Queue()..status = status;
      await queue.add(_file());
      await queue.add(_file(), notice: 'n2');
      await queue.flush();
      expect(queue.sent, hasLength(2));
      expect(queue.mail.of('actor-1').map((i) => i.refused), [status, status]);
      expect(queue.mail.waiting('actor-1'), 0);
    }
  });

  test('enviada com o app fechado não sobe de novo', () async {
    final app = _Queue();
    final photo = _file();
    await app.add(photo);

    final closed = _Queue(readOnly: true);
    await closed.mail.restore();
    await closed.flush();
    expect(closed.sent, hasLength(1));
    expect(photo.existsSync(), isFalse);

    // O aplicativo ainda tem o item; sem o arquivo, só tira da fila.
    await app.flush();
    expect(app.sent, isEmpty);
    expect(app.mail.of('actor-1'), isEmpty);
  });

  test(
    'depois de falhar espera para tentar de novo; o toque não espera',
    () async {
      final queue = _Queue()..status = 500;
      await queue.add(_file());
      await queue.flush();
      await queue.flush();
      expect(queue.sent, hasLength(1));
      await queue.flush(force: true);
      expect(queue.sent, hasLength(2));
      // Foto nova também não fica esperando pela falha da outra.
      queue.status = 200;
      await queue.add(_file(), notice: 'n2');
      await queue.flush();
      expect(queue.mail.waiting('actor-1'), 0);
    },
  );

  test('uma foto demorada não segura o registro seguinte', () async {
    final hold = Completer<void>();
    final paths = <String>[];
    final client = MockClient((request) async {
      paths.add(request.url.path);
      if (request.url.path.endsWith('/photo')) await hold.future;
      return http.Response(
        request.url.path.endsWith('batches') ? '{"results":[]}' : '{}',
        200,
      );
    });
    final mail = FieldMail();
    await mail.add(
      actorId: 'actor-1',
      noticeId: 'n1',
      path: 'photo',
      body: {'file': _file().path},
    );
    final session = await signedInSession(['OPER']);
    final outbox = Outbox()..setIdentity(session.identity);
    final sync = SyncService(
      outbox: outbox,
      baseUrl: 'https://base.traceagro.test',
      mail: mail,
      client: client,
    );
    addTearDown(sync.dispose);
    await sync.sync();
    await pumpEventQueue();
    expect(paths, ['/v1/notices/n1/photo']);
    outbox.enqueue(
      kind: EventKind.fieldNotice,
      subjectId: 'property-1',
      subjectType: 'PROPERTY',
      subjectLabel: 'Outra coisa',
      payload: {'kind': 'OTHER'},
    );
    await sync.sync().timeout(const Duration(seconds: 5));
    expect(paths.last, '/v1/sync/batches');
    hold.complete();
    await sync.sendPhotos();
    expect(mail.waiting('actor-1'), 0);
  });

  test('com o aplicativo fechado a foto sobe e sai do aparelho', () async {
    final api = FakeApi(['OPER'], farms: ['A']);
    // A sessão fica gravada, como depois de entrar no aplicativo.
    final session = AuthSession(baseUrl: apiBaseUrl, client: api.client);
    await session.login('pessoa@fazenda.test', 'senha');
    final photo = _file();
    await FieldMail().add(
      actorId: session.identity.actorId,
      noticeId: 'n1',
      path: 'photo',
      body: {'file': photo.path},
    );
    expect(await sendWithAppClosed(client: api.client), isTrue);
    expect(api.paths, contains('/v1/notices/n1/photo'));
    expect(photo.existsSync(), isFalse);
  });
}
