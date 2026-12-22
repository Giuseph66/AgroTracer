import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/auth/new_password_screen.dart';
import 'package:traceagro_app/features/profile/profile_screen.dart';
import 'package:traceagro_app/features/profile/profile_words.dart';
import 'package:traceagro_app/features/settings/settings_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

Finder _key(String name) => find.byKey(ValueKey(name));

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  Future<AppServices> open(
    WidgetTester tester,
    FakeApi api, {
    UiStyle style = UiStyle.guided,
  }) async {
    phone(tester);
    final services = await appServices(api, style: style);
    addTearDown(services.dispose);
    await tester.pumpWidget(
      appWith(services, const Scaffold(body: SettingsScreen())),
    );
    await tester.pumpAndSettle();
    return services;
  }

  Future<void> toProfile(WidgetTester tester) async {
    await tap(tester, _key('settings-profile'));
    expect(find.byType(ProfileScreen), findsOneWidget);
  }

  test('iniciais, telefone e papéis em palavra de curral', () {
    expect(initials('João da Silva'), 'JS');
    expect(initials('  érica '), 'É');
    expect(initials(''), '?');
    expect(formatPhone('64999991234'), '(64) 99999-1234');
    expect(formatPhone('6436311234'), '(64) 3631-1234');
    expect(formatPhone('64'), '64');
    expect(roleWords(['OPER', 'PUBL']), ['Cuida do gado no curral']);
    expect(roleWords(['PUBL']), ['Só consulta']);
  });

  for (final style in UiStyle.values) {
    testWidgets('o cartão de quem está usando abre o perfil (${style.name})', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      final api = FakeApi(['OPER']);
      final services = await open(tester, api, style: style);
      expect(find.bySemanticsLabel('Meu perfil, João'), findsOneWidget);
      await toProfile(tester);

      expect(find.text('Cuida do gado no curral'), findsOneWidget);
      expect(find.text('Fazenda A'), findsOneWidget);
      expect(find.text('Entra com código'), findsOneWidget);
      expect(find.text('Telefone'), findsNothing);
      // Quem entra por código não tem senha para trocar.
      expect(_key('profile-password'), findsNothing);
      expect(tester.takeException(), isNull);

      await tap(tester, _key('profile-logout'));
      expect(_key('logout-confirm'), findsOneWidget);
      services.sync.stop();
      semantics.dispose();
    });
  }

  testWidgets('o motorista também chega ao perfil', (tester) async {
    final services = await open(tester, FakeApi(['TRAN']));
    await toProfile(tester);
    expect(find.text('Motorista do gado'), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('mudar o nome vale na base e na identidade guardada', (
    tester,
  ) async {
    final api = FakeApi(['OPER']);
    final services = await open(tester, api);
    await toProfile(tester);
    await tap(tester, _key('profile-name'));
    // Nada pré-preenchido: a pessoa escreve.
    expect(
      tester.widget<TextField>(_key('profile-name-field')).controller!.text,
      isEmpty,
    );
    await tap(tester, _key('profile-save'));
    expect(find.text('Escreva o seu nome.'), findsOneWidget);
    await tester.enterText(_key('profile-name-field'), '  Maria das Dores ');
    await tap(tester, _key('profile-save'));

    expect(api.name, 'Maria das Dores');
    expect(find.text('Nome guardado'), findsOneWidget);
    // O servidor já aceitou: nada espera envio.
    expect(find.text('Guardado no aparelho'), findsNothing);
    expect(services.auth.identity.actorName, 'Maria das Dores');
    expect(services.outbox.identity.actorName, 'Maria das Dores');
    final prefs = await SharedPreferences.getInstance();
    expect(
      prefs.getString('traceagro.auth.identity'),
      contains('Maria das Dores'),
    );
    await tap(tester, find.text('Voltar ao perfil'));
    expect(find.text('Maria das Dores'), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('telefone entra pelo teclado da tela', (tester) async {
    final api = FakeApi(['OPER']);
    final services = await open(tester, api);
    await toProfile(tester);
    await tap(tester, _key('profile-phone'));
    for (final d in '649999'.split('')) {
      await tap(tester, _key('pad-$d'));
    }
    await tap(tester, _key('profile-save'));
    expect(find.textContaining('10 ou 11'), findsOneWidget);
    for (final d in '91234'.split('')) {
      await tap(tester, _key('pad-$d'));
    }
    await tap(tester, _key('profile-save'));
    expect(api.phone, '64999991234');
    await tap(tester, find.text('Voltar ao perfil'));
    expect(find.text('(64) 99999-1234'), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('sem internet mostra o que sabe e não muda nada', (tester) async {
    final api = FakeApi(['OPER'])
      ..phone = '64999991234'
      ..email = 'joao@fazenda.test';
    final services = await open(tester, api);
    api.offline = true;
    await toProfile(tester);
    expect(find.text('(64) 99999-1234'), findsOneWidget);
    expect(find.text('joao@fazenda.test'), findsOneWidget);
    expect(
      find.text('Sem internet. Para mudar, precisa de internet.'),
      findsOneWidget,
    );
    await tap(tester, _key('profile-name'));
    await tester.enterText(_key('profile-name-field'), 'Outro Nome');
    await tap(tester, _key('profile-save'));
    expect(find.textContaining('precisa de internet'), findsOneWidget);
    expect(services.auth.identity.actorName, 'João');
    services.sync.stop();
  });

  testWidgets('fazenda parada não é "sem internet"', (tester) async {
    final api = FakeApi(['OPER']);
    final services = await open(tester, api);
    api.suspended = true;
    await toProfile(tester);
    expect(
      find.textContaining('acesso da fazenda está parado'),
      findsOneWidget,
    );
    expect(find.textContaining('Sem internet'), findsNothing);
    services.sync.stop();
  });

  testWidgets('o recado do telefone não esconde teclas e sai ao digitar', (
    tester,
  ) async {
    final services = await open(tester, FakeApi(['OPER']));
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(360, 640);
    await tester.pumpAndSettle();
    await toProfile(tester);
    await tap(tester, _key('profile-phone'));
    await tap(tester, _key('profile-save'));
    expect(find.textContaining('10 ou 11'), findsOneWidget);
    for (var d = 0; d < 10; d++) {
      expect(_key('pad-$d').hitTestable(), findsOneWidget, reason: 'tecla $d');
    }
    await tap(tester, _key('pad-6'));
    expect(find.textContaining('10 ou 11'), findsNothing);
    services.sync.stop();
  });

  testWidgets('trocar a senha pelo perfil não derruba a pessoa', (
    tester,
  ) async {
    final api = FakeApi(['PROD'])
      ..hasPassword = true
      ..email = 'joao@fazenda.test';
    final services = await open(tester, api);
    await toProfile(tester);
    await tap(tester, _key('profile-password'));
    expect(find.byType(NewPasswordScreen), findsOneWidget);
    expect(find.text('Sua senha de agora'), findsOneWidget);

    // No primeiro passo o rodapé volta para o perfil, não sai da conta.
    await tap(tester, _key('password-back'));
    expect(find.byType(NewPasswordScreen), findsNothing);
    expect(services.auth.isAuthenticated, isTrue);

    await tap(tester, _key('profile-password'));
    Future<void> type(String step, String text) async {
      await tester.enterText(_key('password-field-$step'), text);
      await tap(tester, _key('password-next'));
    }

    await type('current', api.password);
    await type('next', 'senha-nova-9');
    // Um pedido que saiu com o token antigo responde depois da troca.
    final hold = api.holdMe = Completer<void>();
    final late = services.sync.ping();
    await type('again', 'senha-nova-9');
    hold.complete();
    await late;
    await tester.pumpAndSettle();

    expect(api.password, 'senha-nova-9');
    expect(services.auth.token, 'token-novo');
    expect(services.auth.isAuthenticated, isTrue);
    expect(find.text('Senha trocada'), findsOneWidget);
    expect(find.text('Guardado no aparelho'), findsNothing);
    await tap(tester, find.text('Voltar ao perfil'));
    expect(find.byType(ProfileScreen), findsOneWidget);
    services.sync.stop();
  });
}
