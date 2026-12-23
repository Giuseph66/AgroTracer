import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/features/home/driver_home_screen.dart';
import 'package:traceagro_app/features/home/guided_home_screen.dart';
import 'package:traceagro_app/features/home/home_screen.dart';
import 'package:traceagro_app/features/notice/notice_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

const _one = {
  'id': 'c1',
  'title': 'Manutenção no sábado',
  'body': 'O sistema para das 22 h às 23 h.',
};

Finder _key(String name) => find.byKey(ValueKey(name));

/// Serviços contra a API de mentira, com a pessoa já dentro.
Future<(AppServices, RecordingVoice)> _services(
  FakeApi api,
  UiStyle style,
) async {
  final voice = RecordingVoice();
  final session = await signedInSession(api.roles);
  final services = AppServices(
    session: session,
    voice: Voice(engine: voice, autoByDefault: true),
    client: api.client,
  );
  await services.ui.init();
  await services.ui.setStyle(style);
  services.outbox.setIdentity(session.identity);
  api.token = 'token-actor-1';
  api.farms = ['A'];
  return (services, voice);
}

Future<(AppServices, RecordingVoice)> _open(
  WidgetTester tester,
  FakeApi api, {
  UiStyle style = UiStyle.guided,
  Widget? screen,
  TextScaler? textScaler,
}) async {
  phone(tester, const Size(360, 700));
  final (services, voice) = await _services(api, style);
  addTearDown(services.dispose);
  final home =
      screen ??
      Scaffold(
        body: style == UiStyle.guided
            ? const GuidedHomeScreen()
            : const HomeScreen(),
      );
  await tester.pumpWidget(appWith(services, home, textScaler: textScaler));
  await tester.pumpAndSettle();
  return (services, voice);
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  for (final style in UiStyle.values) {
    testWidgets('aparece no Início e fecha no toque: ${style.name}', (
      tester,
    ) async {
      final api = FakeApi(['OPER'], farms: ['A'])..announcements = [_one];
      final (services, voice) = await _open(
        tester,
        api,
        style: style,
        textScaler: const TextScaler.linear(1.6),
      );
      expect(find.text('Manutenção no sábado'), findsOneWidget);
      // Nada fala sozinho: o comunicado só sai no toque em Ouvir.
      expect(voice.spoken.join(' '), isNot(contains('Manutenção')));
      final listen = find.descendant(
        of: _key('announcement-c1'),
        matching: find.text('Ouvir'),
      );
      await tap(tester, listen);
      expect(voice.spoken.last, contains('das 22 h'));
      await services.voice.stop();
      await tester.pumpAndSettle();

      await tap(tester, _key('announcement-close'));
      expect(find.text('Manutenção no sábado'), findsNothing);
      expect(api.dismissed, ['c1']);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('o motorista também recebe', (tester) async {
    final api = FakeApi(['TRAN'], farms: ['A'])..announcements = [_one];
    await _open(tester, api, screen: const DriverHomeScreen());
    expect(find.text('Manutenção no sábado'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('não aparece em tela de campo', (tester) async {
    final api = FakeApi(['OPER'], farms: ['A'])..announcements = [_one];
    await _open(tester, api, screen: const NoticeScreen());
    expect(find.text('Manutenção no sábado'), findsNothing);
  });

  test('sem internet mostra o último e fecha; depois manda', () async {
    final api = FakeApi(['OPER'], farms: ['A'])..announcements = [_one];
    final (first, _) = await _services(api, UiStyle.guided);
    await first.announcements.refresh();
    expect(first.announcements.open.single.id, 'c1');
    first.dispose();

    api.offline = true;
    final (later, _) = await _services(api, UiStyle.guided);
    addTearDown(later.dispose);
    await later.announcements.refresh();
    expect(later.announcements.open.single.title, 'Manutenção no sábado');
    await later.announcements.dismiss('c1');
    expect(later.announcements.open, isEmpty);
    expect(api.dismissed, isEmpty);

    api.offline = false;
    await later.announcements.refresh(now: true);
    expect(api.dismissed, ['c1']);
    expect(later.announcements.open, isEmpty);
  });

  test('fechado no site some no aplicativo', () async {
    final api = FakeApi(['OPER'], farms: ['A'])..announcements = [_one];
    final (services, _) = await _services(api, UiStyle.guided);
    addTearDown(services.dispose);
    await services.announcements.refresh();
    api.dismissed.add('c1');
    await services.announcements.refresh(now: true);
    expect(services.announcements.open, isEmpty);
  });

  test(
    'fechar com a busca no caminho não traz o comunicado de volta',
    () async {
      final api = FakeApi(['OPER'], farms: ['A'])..announcements = [_one];
      final (services, _) = await _services(api, UiStyle.guided);
      addTearDown(services.dispose);
      await services.announcements.refresh();
      api.holdAnnouncements = Completer<void>();
      final late = services.announcements.refresh(now: true);
      await pumpEventQueue();
      await services.announcements.dismiss('c1');
      api.holdAnnouncements!.complete();
      await late;
      expect(api.dismissed, ['c1']);
      expect(services.announcements.open, isEmpty);
    },
  );

  for (final style in UiStyle.values) {
    testWidgets('no tamanho máximo não esconde as tarefas: ${style.name}', (
      tester,
    ) async {
      final long = {
        'id': 'c2',
        'title': 'Atenção ' * 10,
        'body': 'O sistema vai parar no sábado à noite. ' * 12,
      };
      final api = FakeApi(['OPER'], farms: ['A'])..announcements = [long];
      await _open(
        tester,
        api,
        style: style,
        textScaler: const TextScaler.linear(1.6),
      );
      final first = find.byWidgetPredicate((w) {
        final key = w.key;
        return key is ValueKey<String> && key.value.startsWith('home-action-');
      }).first;
      // No Passo a passo, o estilo inicial, a primeira figura segue na tela.
      // Nos outros, com esta letra, ela já começa no fim sem comunicado.
      if (style == UiStyle.guided) {
        expect(tester.getTopLeft(first).dy, lessThan(700));
      }
      expect(
        tester.getSize(find.byKey(const ValueKey('announcement-c2'))).height,
        lessThan(300),
      );
      expect(tester.takeException(), isNull);
      await tap(tester, find.text('Ler tudo'));
      expect(find.text('Mostrar menos'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
