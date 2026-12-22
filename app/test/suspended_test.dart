import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/suspended_banner.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/auth/login_screen.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

void _weigh(AppServices services) => services.outbox.enqueue(
  kind: EventKind.weighing,
  subjectId: 'animal-A',
  animalId: 'animal-A',
  subjectLabel: 'Brinco 10A',
  payload: {'weightKg': 300},
);

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  for (final style in UiStyle.values) {
    testWidgets('${style.name}: suspenso não sai, guarda e volta sozinho', (
      tester,
    ) async {
      phone(tester, const Size(360, 740));
      final api = FakeApi(['OPER']);
      final voice = RecordingVoice();
      final services = await appServices(api, style: style, voice: voice);
      addTearDown(services.dispose);
      await services.voice.setAuto(true);
      await tester.pumpWidget(appWith(services, const AppShell()));
      await tester.pumpAndSettle();
      expect(find.text(suspendedMessage), findsNothing);

      api.suspended = true;
      await tester.pump(const Duration(seconds: 9));
      await tester.pumpAndSettle();
      expect(services.auth.isAuthenticated, isTrue);
      expect(find.text(suspendedMessage), findsOneWidget);
      expect(voice.spoken, contains(suspendedMessage));
      expect(services.herd.animals, hasLength(1), reason: 'nada some');

      _weigh(services);
      api.requests.clear();
      await tester.pump(const Duration(seconds: 17));
      await tester.pumpAndSettle();
      expect(services.outbox.entries.single.state, SyncState.pendingSync);
      expect(
        api.paths.where((p) => p.endsWith('/sync/batches')),
        isEmpty,
        reason: 'fila quieta enquanto parado',
      );
      expect(find.text('1 registro guardado aqui'), findsOneWidget);
      expect(find.textContaining('internet'), findsNothing);
      expect(tester.takeException(), isNull);

      api.suspended = false;
      await tester.pump(const Duration(seconds: 9));
      await tester.pumpAndSettle();
      expect(find.text(suspendedMessage), findsNothing);
      expect(api.received, hasLength(1));
      services.sync.stop();
    });
  }

  test('abrir o app suspenso não faz logout', () async {
    final api = FakeApi(['OPER']);
    final services = await appServices(api);
    api.suspended = true;
    await services.auth.bootstrap();
    expect(services.auth.isAuthenticated, isTrue);
    expect(services.auth.suspended, isTrue);

    // Fechou e abriu sem internet: continua sabendo que está parado.
    final reopened = AuthSession(
      baseUrl: 'https://base.traceagro.test',
      client: api.client,
    );
    api.offline = true;
    await reopened.restore();
    await reopened.bootstrap();
    expect(reopened.isAuthenticated, isTrue);
    expect(reopened.suspended, isTrue);
    services.sync.stop();
  });

  for (final (by, extra) in [
    ('código', ' Depois peça um código novo.'),
    ('e-mail', ''),
  ]) {
    testWidgets('entrada com o cliente parado, por $by', (tester) async {
      phone(tester, const Size(412, 915));
      final api = FakeApi(['OPER'])..suspended = true;
      final services = AppServices(
        session: AuthSession(
          baseUrl: 'https://base.traceagro.test',
          client: api.client,
        ),
        client: api.client,
      );
      addTearDown(services.dispose);
      await services.ui.init();
      await tester.pumpWidget(appWith(services, const LoginScreen()));
      await tester.pump();

      if (by == 'código') {
        for (final digit in '12345678'.split('')) {
          await tap(tester, find.byKey(ValueKey('pad-$digit')));
        }
      } else {
        await tap(tester, find.text('Entrar com e-mail'));
        await tap(tester, find.text('Entrar'));
      }
      expect(
        find.text(
          'O acesso da fazenda está parado. Fale com quem cuida da fazenda.'
          '$extra',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('não conferem'), findsNothing);
    });
  }
}
