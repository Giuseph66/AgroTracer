import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/auth/new_password_screen.dart';
import 'package:traceagro_app/main.dart';

import 'support/test_session.dart';

const _old = 'provisoria-1';
const _new = 'minha senha 2';

/// API com uma conta de senha provisória.
class _Api {
  bool offline = false;
  bool must = true;
  String password = _old;
  String token = 'token-velho';
  final paths = <String>[];
  final authorizations = <String?>[];
  Map<String, Object?>? body;

  late final client = MockClient(_handle);

  Map<String, Object?> get _principal => {
    'organizationId': 'org-1',
    'actorId': 'actor-1',
    'deviceId': 'device-1',
    'propertyId': 'property-1',
    'propertyName': 'Fazenda Teste',
    'name': 'João',
    'roles': ['OPER'],
    'permissions': ['field.operate'],
    'mustChangePassword': must,
  };

  Future<http.Response> _handle(http.Request request) async {
    if (offline) throw http.ClientException('Failed to fetch');
    final path = request.url.path.replaceFirst('/v1', '');
    paths.add(path);
    authorizations.add(request.headers['authorization']);
    http.Response json(Object value, [int status = 200]) =>
        http.Response(jsonEncode(value), status);
    if (path == '/auth/config') return json({'mode': 'dev'});
    if (path == '/auth/dev-login' || path == '/auth/pair') {
      return json({'accessToken': token, 'principal': _principal}, 201);
    }
    if (request.headers['authorization'] != 'Bearer $token') {
      return json({'message': 'sessão encerrada'}, 401);
    }
    if (path == '/auth/me') return json({'data': _principal});
    if (path == '/auth/refresh') return json({'accessToken': token});
    if (path == '/auth/password') {
      body = (jsonDecode(request.body) as Map).cast<String, Object?>();
      if (body!['currentPassword'] != password) {
        return json({'message': 'a senha atual não confere'}, 400);
      }
      password = body!['newPassword'] as String;
      must = false;
      token = 'token-novo';
      return json({
        'data': {'changed': true, 'accessToken': token},
      });
    }
    if (path == '/sync-state') return json({'lastSequence': 0});
    return json({'data': <Object>[]});
  }
}

AppServices _services(_Api api) => AppServices(
  session: AuthSession(
    baseUrl: 'https://base.traceagro.test',
    client: api.client,
  ),
  voice: Voice(engine: RecordingVoice(), autoByDefault: true),
  client: api.client,
);

Finder _key(String name) => find.byKey(ValueKey(name));

Future<void> _tap(WidgetTester tester, String name) async {
  await tester.ensureVisible(_key(name));
  await tester.pumpAndSettle();
  await tester.tap(_key(name));
  await tester.pumpAndSettle();
}

Future<void> _type(WidgetTester tester, String step, String text) async {
  await tester.ensureVisible(_key('password-field-$step'));
  await tester.pumpAndSettle();
  await tester.enterText(_key('password-field-$step'), text);
  await _tap(tester, 'password-next');
}

Future<AppServices> _enter(
  WidgetTester tester,
  _Api api, {
  Size size = const Size(412, 915),
  TextScaler? textScaler,
  UiStyle? style,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final services = _services(api);
  addTearDown(services.dispose);
  await services.ui.init();
  await services.login('pessoa@fazenda.test', _old);
  if (style != null) await services.ui.setStyle(style);
  await tester.pumpWidget(
    appWith(services, const AuthGate(), textScaler: textScaler),
  );
  await services.auth.bootstrap();
  await tester.pumpAndSettle();
  return services;
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  testWidgets('senha provisória: cria a dele antes de seguir, sem sair', (
    tester,
  ) async {
    final api = _Api();
    final services = await _enter(tester, api);
    expect(find.byType(NewPasswordScreen), findsOneWidget);
    // Nada sai do aparelho com o token que vai morrer.
    expect(api.paths, isNot(contains('/animals')));
    final held = services.outbox.enqueue(
      kind: EventKind.weighing,
      subjectId: 'animal-1',
      animalId: 'animal-1',
      subjectLabel: 'Brinco 1',
      payload: {'weightKg': 300},
    );

    // A senha recebida ainda está na memória: não pergunta de novo.
    expect(find.text('Crie a sua senha'), findsOneWidget);
    await _type(tester, 'next', 'curta');
    expect(find.textContaining('pelo menos 8'), findsOneWidget);
    await _type(tester, 'next', _old);
    expect(find.textContaining('diferente'), findsOneWidget);
    await _type(tester, 'next', _new);
    await _type(tester, 'again', 'outra coisa 9');
    expect(find.textContaining('estão diferentes'), findsOneWidget);
    await _type(tester, 'again', _new);

    expect(api.body, {'currentPassword': _old, 'newPassword': _new});
    expect(services.auth.mustChangePassword, isFalse);
    expect(services.auth.token, 'token-novo');
    expect(services.auth.isAuthenticated, isTrue);
    expect(find.byType(NewPasswordScreen), findsNothing);
    expect(
      services.outbox.entries.map((e) => e.eventId),
      contains(held.eventId),
    );
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('traceagro.auth.token'), 'token-novo');
    for (final key in prefs.getKeys()) {
      expect('${prefs.get(key)}', isNot(contains(_new)), reason: key);
      expect('${prefs.get(key)}', isNot(contains(_old)), reason: key);
    }
    services.sync.stop();
  });

  testWidgets(
    'senha recebida trocada depois de entrar: pergunta e usa a nova',
    (tester) async {
      final api = _Api();
      final services = await _enter(tester, api);
      api.password = 'outra-provisoria';
      await _type(tester, 'next', _new);
      await _type(tester, 'again', _new);
      expect(find.text('Senha que você recebeu'), findsOneWidget);
      await _type(tester, 'current', 'outra-provisoria');
      await _tap(tester, 'password-next');
      await _tap(tester, 'password-next');
      expect(api.body!['currentPassword'], 'outra-provisoria');
      expect(services.auth.mustChangePassword, isFalse);
      services.sync.stop();
    },
  );

  testWidgets('sem internet diz que precisa de internet e fica na tela', (
    tester,
  ) async {
    final api = _Api();
    final services = await _enter(tester, api);
    await _type(tester, 'next', _new);
    api.offline = true;
    await _type(tester, 'again', _new);
    expect(find.textContaining('Precisa de internet'), findsWidgets);
    expect(services.auth.mustChangePassword, isTrue);
    expect(find.byType(NewPasswordScreen), findsOneWidget);
  });

  testWidgets('reabrir sem internet continua pedindo, e pergunta a recebida', (
    tester,
  ) async {
    final api = _Api();
    final first = _services(api);
    await first.login('pessoa@fazenda.test', _old);
    first.dispose();

    api.offline = true;
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final services = _services(api);
    addTearDown(services.dispose);
    await services.ui.init();
    await services.auth.restore();
    await services.auth.bootstrap();
    await tester.pumpWidget(appWith(services, const AuthGate()));
    await tester.pumpAndSettle();
    expect(find.text('Senha que você recebeu'), findsOneWidget);

    api.offline = false;
    await _type(tester, 'current', 'errada-123');
    await _type(tester, 'next', _new);
    await _type(tester, 'again', _new);
    expect(find.textContaining('não confere'), findsOneWidget);
    await _type(tester, 'current', _old);
    await _tap(tester, 'password-next');
    await _tap(tester, 'password-next');
    expect(services.auth.mustChangePassword, isFalse);
    services.sync.stop();
  });

  test(
    'entrada por código não pede senha nova, nem ao conferir depois',
    () async {
      final api = _Api();
      final services = _services(api);
      addTearDown(services.dispose);
      await services.pair('123456');
      expect(services.auth.mustChangePassword, isFalse);
      await services.auth.bootstrap();
      expect(services.auth.mustChangePassword, isFalse);
      services.sync.stop();
    },
  );

  test('conta sem pedido de troca entra direto', () async {
    final api = _Api()..must = false;
    final services = _services(api);
    addTearDown(services.dispose);
    await services.login('pessoa@fazenda.test', _old);
    expect(services.auth.mustChangePassword, isFalse);
    services.sync.stop();
  });

  for (final style in UiStyle.values) {
    testWidgets('cabe em 360×640 com letra grande (${style.name})', (
      tester,
    ) async {
      final api = _Api();
      await _enter(
        tester,
        api,
        size: const Size(360, 640),
        textScaler: const TextScaler.linear(1.8),
        style: style,
      );
      expect(tester.takeException(), isNull);
      await _type(tester, 'next', 'curta');
      expect(tester.takeException(), isNull);
      await _type(tester, 'next', _new);
      expect(tester.takeException(), isNull);
    });
  }
}
