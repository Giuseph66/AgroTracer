import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/letter_size.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/onboarding/onboarding_screen.dart';
import 'package:traceagro_app/features/settings/settings_screen.dart';

import 'support/test_session.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  final next = find.byKey(const ValueKey('onboarding-next'));
  bool enabled(WidgetTester tester) =>
      tester.widget<ButtonStyleButton>(next).onPressed != null;

  Future<void> tap(WidgetTester tester, String key) async {
    final finder = find.byKey(ValueKey(key));
    await tester.ensureVisible(finder);
    await tester.pump();
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  void size(WidgetTester tester, Size size) {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
  }

  testWidgets('fala, treina sem gravar, mantém o passo ao girar e marca visto, '
      'em 360x740 com letra 1,5', (tester) async {
    size(tester, const Size(360, 740));
    final voice = RecordingVoice();
    final services = await signedInServices(
      ['TECN'],
      style: UiStyle.guided,
      voice: voice,
    );
    addTearDown(services.dispose);
    var done = 0;
    await tester.pumpWidget(
      appWith(
        services,
        OnboardingScreen(onDone: () => done++),
        textScaler: const TextScaler.linear(1.5),
      ),
    );
    await tester.pumpAndSettle();

    expect(voice.spoken.single, startsWith('Quer que eu leia as telas?'));
    expect(enabled(tester), isFalse);
    await tap(tester, 'onboarding-voice-yes');
    expect(services.voice.auto, isTrue);
    await tap(tester, 'onboarding-next');

    expect(voice.spoken.last, 'Toque na letra que você lê melhor.');
    await tap(tester, 'letter-big');
    expect(services.ui.letterSize, LetterSize.big);
    await tap(tester, 'onboarding-next');

    expect(find.text('TREINO'), findsOneWidget);
    await tap(tester, 'pad-9');
    await tap(tester, 'pad-9');
    expect(find.byKey(const ValueKey('onboarding-wrong')), findsOneWidget);
    expect(enabled(tester), isFalse);

    size(tester, const Size(740, 360));
    await tester.pumpAndSettle();
    expect(find.text('TREINO'), findsOneWidget);
    size(tester, const Size(360, 740));
    await tester.pumpAndSettle();

    await tap(tester, 'pad-2');
    await tap(tester, 'pad-5');
    expect(find.byKey(const ValueKey('onboarding-right')), findsOneWidget);
    expect(services.outbox.entries, isEmpty);
    expect(services.outbox.currentSequence, 0);

    await tap(tester, 'onboarding-next');
    expect(voice.spoken.last, startsWith('Sem internet?'));
    await tap(tester, 'onboarding-next');
    expect(
      find.byKey(const ValueKey('onboarding-action-vaccination')),
      findsOneWidget,
    );
    expect(await OnboardingScreen.isDone('actor-1'), isFalse);
    await tap(tester, 'onboarding-next');

    expect(done, 1);
    expect(await OnboardingScreen.isDone('actor-1'), isTrue);
    expect(await OnboardingScreen.isDone('actor-2'), isFalse);
    expect(tester.takeException(), isNull);
  });

  testWidgets('treino: teclado inteiro visível e parado após o erro', (
    tester,
  ) async {
    size(tester, const Size(360, 740));
    final services = await signedInServices(['OPER'], style: UiStyle.guided);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, OnboardingScreen(onDone: () {})));
    await tap(tester, 'onboarding-voice-no');
    await tap(tester, 'onboarding-next');
    await tap(tester, 'onboarding-next');

    Rect key(String k) => tester.getRect(find.byKey(ValueKey(k)));
    final before = key('pad-2');
    expect(key('pad-0').bottom, lessThan(key('onboarding-next').top));
    for (final k in ['pad-9', 'pad-9']) {
      await tester.tap(find.byKey(ValueKey(k)));
      await tester.pump();
    }
    expect(find.byKey(const ValueKey('onboarding-wrong')), findsOneWidget);
    expect(key('pad-2'), before);
  });

  testWidgets('só mostra o que a pessoa pode fazer', (tester) async {
    final services = await signedInServices(['VETE'], style: UiStyle.guided);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, OnboardingScreen(onDone: () {})));
    await tap(tester, 'onboarding-voice-no');
    await tap(tester, 'onboarding-next');
    await tap(tester, 'onboarding-next');
    await tap(tester, 'pad-2');
    await tap(tester, 'pad-5');
    await tap(tester, 'onboarding-next');
    await tap(tester, 'onboarding-next');

    expect(
      find.byKey(const ValueKey('onboarding-action-vaccination')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('onboarding-action-weighing')),
      findsNothing,
    );
  });

  void enqueue(AppServices services) => services.outbox.enqueue(
    kind: EventKind.weighing,
    subjectId: 'a1',
    subjectLabel: 'Brinco 25',
    payload: {'weightKg': 400},
  );

  for (final viaMore in [false, true]) {
    testWidgets('sair com pendência pede duas confirmações'
        '${viaMore ? ', também por Mais opções' : ''}', (tester) async {
      size(tester, const Size(360, 740));
      final services = await signedInServices(['OPER'], style: UiStyle.guided);
      addTearDown(services.dispose);
      enqueue(services);
      await tester.pumpWidget(
        appWith(
          services,
          const Scaffold(body: SettingsScreen()),
          textScaler: const TextScaler.linear(1.5),
        ),
      );
      await tester.pump();

      if (viaMore) {
        await tap(tester, 'settings-more');
        await tester.scrollUntilVisible(
          find.text('Sair e trocar de conta'),
          300,
          scrollable: find.byType(Scrollable).last,
        );
        await tester.ensureVisible(find.text('Sair e trocar de conta'));
        await tester.pump();
        await tester.tap(find.text('Sair e trocar de conta'));
        await tester.pumpAndSettle();
      } else {
        await tap(tester, 'settings-logout');
      }

      expect(
        find.text('1 registro seu ainda não foi enviado.'),
        findsOneWidget,
      );
      Offset confirm() =>
          tester.getCenter(find.byKey(const ValueKey('logout-confirm')));
      final firstPlace = confirm();
      await tap(tester, 'logout-confirm');
      expect(confirm(), isNot(firstPlace));
      expect(services.auth.isAuthenticated, isTrue);
      expect(find.textContaining('entrar de novo'), findsOneWidget);
      await tap(tester, 'logout-confirm');

      expect(services.auth.isAuthenticated, isFalse);
      expect(services.outbox.entries, hasLength(1));
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets(
    'pendência de outra pessoa não segura quem sai; Som desliga e liga',
    (tester) async {
      final services = await signedInServices(['OPER'], style: UiStyle.guided);
      addTearDown(services.dispose);
      enqueue(services);
      services.outbox.setIdentity(
        (await signedInSession(['OPER'], actorId: 'actor-2')).identity,
      );
      await tester.pumpWidget(
        appWith(services, const Scaffold(body: SettingsScreen())),
      );
      await tap(tester, 'settings-sound');
      expect(services.voice.auto, isFalse);
      await tap(tester, 'settings-sound');
      expect(services.voice.auto, isTrue);
      await tap(tester, 'settings-logout');
      expect(find.text('Quer sair?'), findsOneWidget);
      await tap(tester, 'logout-confirm');
      expect(services.auth.isAuthenticated, isFalse);
    },
  );

  for (final style in [UiStyle.standard, UiStyle.cards]) {
    testWidgets('${style.name}: Som e Aprender de novo na tela de sempre', (
      tester,
    ) async {
      size(tester, const Size(360, 740));
      final services = await signedInServices(['OPER'], style: style);
      addTearDown(services.dispose);
      await tester.pumpWidget(
        appWith(
          services,
          const Scaffold(body: SettingsScreen()),
          textScaler: const TextScaler.linear(1.5),
        ),
      );
      await tap(tester, 'settings-sound');
      expect(services.voice.auto, isFalse);
      await tap(tester, 'settings-letter');
      expect(find.byType(LetterSizePicker), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('guided-appbar-back')));
      await tester.pumpAndSettle();
      await tap(tester, 'settings-learn');
      expect(find.byType(OnboardingScreen), findsOneWidget);
      await tap(tester, 'onboarding-skip');
      expect(find.byType(OnboardingScreen), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  // Quem não lê não leria o convite para ligar a voz.
  test('a voz nasce ligada e respeita quem desligou', () async {
    SharedPreferences.setMockInitialValues({});
    final engine = RecordingVoice();
    final voice = Voice(engine: engine, autoByDefault: true);
    voice.announce('Digite o código');
    expect(engine.spoken, isEmpty, reason: 'ainda não leu a preferência');
    await voice.init();
    expect(voice.auto, isTrue);
    expect(engine.spoken, ['Digite o código']);

    await voice.setAuto(false);
    final reopened = Voice(engine: engine, autoByDefault: true)
      ..announce('Início');
    await reopened.init();
    expect(reopened.auto, isFalse);
    expect(engine.spoken, ['Digite o código']);
  });
}
