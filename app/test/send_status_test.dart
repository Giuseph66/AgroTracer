import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

final _bar = find.byKey(const ValueKey('send-status'));

Finder _says(String text) =>
    find.descendant(of: _bar, matching: find.text(text));

void _weigh(AppServices services) => services.outbox.enqueue(
  kind: EventKind.weighing,
  subjectId: 'animal-1',
  animalId: 'animal-1',
  subjectLabel: '4127',
  payload: const {'weightKg': 300},
);

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  for (final style in UiStyle.values) {
    testWidgets('${style.name}: fica no pé, com a mesma altura, e não mexe no '
        'Início', (tester) async {
      // A letra dos testes é mais larga que a de verdade: tela larga para a
      // frase caber em uma linha, como cabe no aparelho.
      phone(tester, const Size(800, 900));
      final api = FakeApi(['OPER']);
      final services = await appServices(api, style: style);
      addTearDown(services.dispose);
      await tester.pumpWidget(appWith(services, const AppShell()));
      await tester.pumpAndSettle();

      expect(_says('Tudo enviado'), findsOneWidget);
      expect(tester.getBottomLeft(_bar).dy, 900);
      final height = tester.getSize(_bar).height;
      expect(height, lessThanOrEqualTo(49));
      final tile = find.byKey(const ValueKey('home-action-weighing'));
      final place = tester.getTopLeft(tile);

      api.offline = true;
      _weigh(services);
      await tester.pump(const Duration(seconds: 9));
      await tester.pumpAndSettle();
      expect(_says('1 registro esperando internet'), findsOneWidget);
      expect(tester.getSize(_bar).height, height);
      expect(tester.getTopLeft(tile), place);
      services.sync.stop();
    });
  }

  testWidgets('tentar sozinho sem internet não faz a frase piscar', (
    tester,
  ) async {
    phone(tester);
    final api = FakeApi(['OPER']);
    final services = await appServices(api);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    api.offline = true;
    _weigh(services);
    await tester.pump(const Duration(seconds: 9));
    await tester.pumpAndSettle();

    // Nem a fila nem a conexão mudam durante as tentativas.
    final states = <SyncState>{};
    final links = <Object>{};
    final watch = services.outbox.changes.listen(
      (_) => states.add(services.outbox.entries.single.state),
    );
    void link() => links.add(services.sync.connectivity);
    services.sync.addListener(link);
    for (var i = 0; i < 60; i++) {
      await tester.pump(const Duration(seconds: 1));
      expect(_says('1 registro esperando internet'), findsOneWidget);
    }
    expect(states, isEmpty);
    expect(links, hasLength(1));
    unawaited(watch.cancel());
    services.sync.removeListener(link);

    // A internet volta: sobe sozinho.
    api.offline = false;
    await tester.pump(const Duration(seconds: 9));
    await tester.pumpAndSettle();
    expect(api.received, hasLength(1));
    expect(_says('Tudo enviado'), findsOneWidget);
    services.sync.stop();
  });

  testWidgets('tocar mostra que está enviando e no que deu', (tester) async {
    phone(tester);
    final api = FakeApi(['OPER']);
    final services = await appServices(api);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    api.offline = true;
    _weigh(services);
    await tester.pump(const Duration(seconds: 9));
    await tester.pumpAndSettle();

    await tester.tap(_bar);
    await tester.pump();
    expect(_says('Enviando…'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump();
    expect(_says('Sem internet. Envio sozinho depois.'), findsOneWidget);
    await tester.pump(const Duration(seconds: 7));
    expect(_says('1 registro esperando internet'), findsOneWidget);

    api.offline = false;
    await tester.tap(_bar);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    await tester.pump();
    expect(_says('Enviado!'), findsOneWidget);
    expect(api.received, hasLength(1));
    await tester.pump(const Duration(seconds: 7));
    expect(_says('Tudo enviado'), findsOneWidget);
    services.sync.stop();
  });
}
