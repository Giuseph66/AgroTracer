import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_preferences.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/features/auth/login_screen.dart';

import 'support/fake_api.dart' show tap;
import 'support/test_session.dart';

void main() {
  late List<http.Request> requests;
  late RecordingVoice voice;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    requests = [];
    voice = RecordingVoice();
  });

  Future<AppServices> open(
    WidgetTester tester, {
    int status = 401,
    bool offline = false,
    Size size = const Size(412, 915),
    double scale = 1,
    UiStyle? style,
    bool agree = true,
    String body = '{}',
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    if (style != null) {
      SharedPreferences.setMockInitialValues({
        UiPreferences.lastStyleKey: style.storageValue,
      });
    }
    final services = AppServices(
      session: AuthSession(
        baseUrl: 'https://base.traceagro.test',
        client: MockClient((request) async {
          requests.add(request);
          if (offline) throw http.ClientException('Failed to fetch');
          return http.Response(body, status);
        }),
      ),
      voice: Voice(engine: voice),
    );
    if (!offline) addTearDown(services.dispose);
    await services.ui.init();
    await tester.pumpWidget(
      appWith(
        services,
        const LoginScreen(),
        textScaler: TextScaler.linear(scale),
      ),
    );
    await tester.pump();
    if (agree) {
      await tester.ensureVisible(find.byKey(const ValueKey('terms-check')));
      await tester.tap(find.byKey(const ValueKey('terms-check')));
      await tester.pumpAndSettle();
    }
    return services;
  }

  Future<void> type(WidgetTester tester, String digits) async {
    for (final digit in digits.split('')) {
      final key = find.byKey(ValueKey('pad-$digit'));
      await tester.ensureVisible(key);
      await tester.tap(key);
      await tester.pump();
    }
  }

  String boxes(WidgetTester tester) => [
    for (var i = 0; i < 8; i++)
      tester
          .widget<Text>(
            find.descendant(
              of: find.byKey(ValueKey('code-box-$i')),
              matching: find.byType(Text),
            ),
          )
          .data,
  ].join();

  testWidgets('sem marcar os termos o código não vai; marcando, vai', (
    tester,
  ) async {
    await open(tester, agree: false);
    await type(tester, '40719352');
    await tester.pump();
    expect(requests, isEmpty);
    expect(find.textContaining('Marque que concorda'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('terms-check')));
    await tester.pump();
    await tester.pump();
    expect(requests.first.url.path, '/v1/auth/pair');
  });

  testWidgets('celular bloqueado diz que foi bloqueado e o recado da fazenda', (
    tester,
  ) async {
    await open(
      tester,
      status: 403,
      body:
          '{"code":"ERR-DEV-001","contact":"Ligue para a Maria, (66) 90000-0000."}',
    );
    await type(tester, '40719352');
    await tester.pump();
    await tester.pump();
    expect(
      find.textContaining('Este celular foi bloqueado. Ligue para a Maria'),
      findsOneWidget,
    );
    expect(find.textContaining('já venceu'), findsNothing);
  });

  testWidgets('o oitavo número envia o código sozinho, uma vez', (
    tester,
  ) async {
    await open(tester);
    await type(tester, '4071935');
    expect(requests, isEmpty);
    expect(boxes(tester), '4071935');

    await type(tester, '2');
    await tester.pump();

    expect(requests, hasLength(1));
    expect(requests.single.url.path, '/v1/auth/pair');
    expect((jsonDecode(requests.single.body) as Map)['code'], '40719352');
  });

  testWidgets('código recusado: recado, voz e casas limpas', (tester) async {
    await open(tester);
    await type(tester, '11112222');
    await tester.pump();

    const message =
        'Este código não confere ou já venceu. Peça um novo na fazenda.';
    expect(find.text(message), findsOneWidget);
    expect(voice.spoken.last, message);
    expect(boxes(tester), isEmpty);
  });

  testWidgets('o teclado não anda ao digitar de novo depois do erro', (
    tester,
  ) async {
    await open(tester, size: const Size(360, 740), scale: 1.5);
    await type(tester, '11112222');
    await tester.pump();

    final key = find.byKey(const ValueKey('pad-1'));
    await tester.ensureVisible(key);
    final before = tester.getTopLeft(key);
    await tester.tap(key);
    await tester.pump();

    expect(tester.getTopLeft(key), before);
  });

  testWidgets('o rebanho aparece quando cabe e nunca faz a entrada rolar', (
    tester,
  ) async {
    final herd = find.byWidgetPredicate(
      (widget) =>
          widget is Image &&
          widget.image is AssetImage &&
          (widget.image as AssetImage).assetName.endsWith('rebanho.png'),
    );
    for (final (size, fits) in [
      (const Size(412, 915), true),
      (const Size(390, 844), true),
      (const Size(800, 1280), true),
      (const Size(360, 640), false),
      (const Size(740, 360), false),
    ]) {
      await open(tester, size: size);
      expect(herd, fits ? findsOneWidget : findsNothing, reason: '$size');
      if (!fits) continue;
      final scroll = tester.state<ScrollableState>(
        find.byType(Scrollable).first,
      );
      expect(scroll.position.maxScrollExtent, 0, reason: '$size');
    }
  });

  testWidgets('429 explica a espera', (tester) async {
    await open(tester, status: 429);
    await type(tester, '11112222');
    await tester.pump();

    expect(find.text('Muitas tentativas. Espere 15 minutos.'), findsOneWidget);
  });

  testWidgets('sem internet explica que a primeira entrada precisa dela', (
    tester,
  ) async {
    final services = await open(tester, offline: true);
    await type(tester, '11112222');
    await tester.pump();

    expect(
      find.text('Sem internet. A primeira entrada precisa de internet.'),
      findsOneWidget,
    );
    expect(boxes(tester), isEmpty);
    // O reteste de conexão deixa um timer armado.
    await tester.pumpWidget(const SizedBox());
    services.dispose();
  });

  for (final style in UiStyle.values) {
    testWidgets('entrar com e-mail continua valendo (${style.name})', (
      tester,
    ) async {
      await open(tester, style: style, size: const Size(360, 740), scale: 1.5);
      final link = find.text('Entrar com e-mail');
      await tester.ensureVisible(link);
      await tester.tap(link);
      // A tela entra girando: só se toca nela depois de parar.
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const ValueKey('login-email')),
        'pessoa@fazenda.test',
      );
      await tester.enterText(
        find.byKey(const ValueKey('login-password')),
        'segredo',
      );
      await tester.ensureVisible(find.text('Entrar'));
      await tester.tap(find.text('Entrar'));
      await tester.pump();
      await tester.pump();

      expect(requests.single.url.path, '/v1/auth/dev-login');
      expect(find.textContaining('E-mail ou senha'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  for (final size in const [Size(360, 740), Size(800, 1280), Size(1280, 800)]) {
    testWidgets('cabe em ${size.width}x${size.height} com letra 1,5', (
      tester,
    ) async {
      await open(tester, size: size, scale: 1.5);
      expect(tester.takeException(), isNull);
      await type(tester, '11112222');
      await tester.pump();
      expect(tester.takeException(), isNull);

      final help = find.text('Não tenho código');
      await tester.ensureVisible(help);
      await tester.tap(help);
      await tester.pumpAndSettle();
      expect(find.textContaining('Gerar código do celular'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  // Alturas úteis comuns de celular, já sem a barra de cima.
  for (final size in const [
    Size(360, 616),
    Size(360, 640),
    Size(360, 776),
    Size(390, 800),
    Size(390, 844),
    Size(412, 868),
    Size(412, 915),
  ]) {
    testWidgets(
      '${size.width.toInt()}×${size.height.toInt()}: tudo na tela sem rolar, '
      'antes e depois de uma recusa',
      (tester) async {
        await open(tester, size: size, style: UiStyle.guided);
        await tester.pumpAndSettle();
        void everything() {
          for (final finder in [
            for (var d = 0; d < 10; d++) find.byKey(ValueKey('pad-$d')),
            find.byKey(const ValueKey('pad-erase')),
            find.byKey(const ValueKey('code-box-7')),
            find.byKey(const ValueKey('terms-check')),
            find.text('Não tenho código'),
            find.text('Entrar com e-mail'),
          ]) {
            expect(finder.hitTestable(), findsOneWidget, reason: '$finder');
            expect(
              tester.getBottomLeft(finder).dy,
              lessThanOrEqualTo(size.height),
              reason: '$finder',
            );
          }
        }

        everything();
        for (final digit in '11112222'.split('')) {
          await tester.tap(find.byKey(ValueKey('pad-$digit')));
          await tester.pump();
        }
        await tester.pumpAndSettle();
        expect(find.textContaining('não confere'), findsOneWidget);
        // A letra de teste é bem mais larga que a de verdade: em 616 o recado
        // ganha linhas que o aparelho não tem (conferido em imagem).
        if (size.height < 640) return;
        everything();
        expect(tester.takeException(), isNull);
      },
    );
  }

  for (final size in const [Size(360, 616), Size(360, 740), Size(412, 915)]) {
    testWidgets(
      'motorista em ${size.width.toInt()}×${size.height.toInt()}: porta '
      'discreta, e a entrada dele cabe sem rolar',
      (tester) async {
        final services = await open(tester, size: size, style: UiStyle.guided);
        await tester.pumpAndSettle();
        final door = find.byKey(const ValueKey('login-driver'));
        expect(tester.getSize(door).shortestSide, greaterThanOrEqualTo(56));
        expect(find.bySemanticsLabel('Sou motorista'), findsOneWidget);

        await tester.tap(door);
        await tester.pumpAndSettle();
        expect(find.text('Código do motorista'), findsOneWidget);
        expect(
          services.voice.current,
          startsWith('Motorista, digite o código'),
        );
        expect(door, findsNothing);
        for (final finder in [
          for (var d = 0; d < 10; d++) find.byKey(ValueKey('pad-$d')),
          find.byKey(const ValueKey('code-box-7')),
          find.byKey(const ValueKey('terms-check')),
          find.text('Não tenho código'),
        ]) {
          expect(finder.hitTestable(), findsOneWidget, reason: '$finder');
          expect(
            tester.getBottomLeft(finder).dy,
            lessThanOrEqualTo(size.height),
          );
        }

        await type(tester, '11112222');
        await tester.pumpAndSettle();
        expect(requests.single.url.path, '/v1/auth/pair');
        expect(find.textContaining('não confere'), findsOneWidget);
        expect(tester.takeException(), isNull);

        await tester.tap(find.byKey(const ValueKey('login-back')));
        await tester.pumpAndSettle();
        expect(find.text('Digite o código'), findsOneWidget);
      },
    );
  }

  testWidgets('360×640 com letra 2,0 rola sem estourar, nas duas entradas', (
    tester,
  ) async {
    await open(
      tester,
      size: const Size(360, 640),
      scale: 2,
      style: UiStyle.guided,
    );
    await type(tester, '11112222');
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tap(tester, find.text('Entrar com e-mail'));
    await tester.ensureVisible(find.text('Entrar'));
    expect(tester.takeException(), isNull);
  });

  testWidgets('com as animações desligadas o brinco não balança', (
    tester,
  ) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await open(tester);
    expect(tester.hasRunningAnimations, isFalse);
    await type(tester, '11112222');
    await tester.pumpAndSettle();
    final before = tester.getTopLeft(find.byKey(const ValueKey('code-box-0')));
    await tester.pump(const Duration(milliseconds: 200));
    expect(tester.getTopLeft(find.byKey(const ValueKey('code-box-0'))), before);
  });
}
