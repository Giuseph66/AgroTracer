import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/features/auth/login_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

const _ask = 'Agora digite os 6 números do aplicativo de verificação.';
const _wrong = 'O código não confere. Use o número que aparece agora.';

Finder _key(String name) => find.byKey(ValueKey(name));

void main() {
  late List<Map<String, Object?>> sent;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    sent = [];
  });

  Future<AppServices> open(
    WidgetTester tester, {
    Size size = const Size(360, 740),
  }) async {
    phone(tester, size);
    final client = MockClient((request) async {
      final body = request.method == 'POST'
          ? (jsonDecode(request.body) as Map).cast<String, Object?>()
          : <String, Object?>{};
      sent.add(body);
      if (request.url.path.endsWith('/pair')) {
        return http.Response(jsonEncode({'code': 'ERR-AUTH-2STEP'}), 401);
      }
      final code = body['twoStepCode'];
      if (code != '123456') {
        return http.Response(
          jsonEncode({
            'code': code == null ? 'ERR-AUTH-2STEP' : 'ERR-AUTH-2STEP-WRONG',
          }),
          401,
        );
      }
      return http.Response(jsonEncode({}), 500);
    });
    final services = AppServices(
      session: AuthSession(
        baseUrl: 'https://base.traceagro.test',
        client: client,
      ),
      client: client,
    );
    addTearDown(services.dispose);
    await services.ui.init();
    await tester.pumpWidget(appWith(services, const LoginScreen()));
    await tester.pump();
    return services;
  }

  Future<void> type(WidgetTester tester, String digits) async {
    for (final digit in digits.split('')) {
      await tap(tester, _key('pad-$digit'));
    }
  }

  testWidgets('pede os 6 números, repete se errar e manda junto da senha', (
    tester,
  ) async {
    await open(tester);
    await tap(tester, find.text('Entrar com e-mail'));
    await tester.enterText(_key('login-email'), 'dono@fazenda.test');
    await tester.enterText(_key('login-password'), 'segredo');
    await tap(tester, find.text('Entrar'));
    expect(find.text(_ask), findsOneWidget);
    expect(find.textContaining('não conferem'), findsNothing);
    expect(_key('pad-1'), findsOneWidget);

    await type(tester, '000000');
    expect(find.text(_wrong), findsOneWidget);
    expect(sent.last, containsPair('twoStepCode', '000000'));
    expect(sent.last, containsPair('password', 'segredo'));

    await type(tester, '123456');
    expect(sent.last, containsPair('twoStepCode', '123456'));
    expect(sent.last, containsPair('email', 'dono@fazenda.test'));
    expect(tester.takeException(), isNull);

    await tap(tester, _key('login-other-email'));
    expect(_key('login-email'), findsOneWidget);
    expect(
      tester.widget<TextField>(_key('login-email')).controller!.text,
      'dono@fazenda.test',
    );
  });

  testWidgets('código de 8 números de quem tem duas etapas: manda ao e-mail', (
    tester,
  ) async {
    await open(tester);
    await type(tester, '12345678');
    expect(
      find.text('Você usa duas etapas. Toque em Entrar com e-mail.'),
      findsOneWidget,
    );
  });
}
