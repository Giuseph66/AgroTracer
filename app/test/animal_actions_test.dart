import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/animal/animal_screen.dart';
import 'package:traceagro_app/features/death/death_screen.dart';
import 'package:traceagro_app/features/identifier/reidentification_screen.dart';

import 'support/test_session.dart';

const _oldChip = '900000000000111';
const _otherChip = '900000000000222';
const _newChip = '900000000000333';

Map<String, Object?> _identifier(String id, String type, String key, String v) =>
    {
      'id': id,
      'type': type,
      key: v,
      'active': true,
      'linkedAt': '2026-01-10T10:00:00Z',
    };

/// Serviços com o rebanho no aparelho; [online] responde os vínculos.
Future<AppServices> _services(
  List<String> roles, {
  bool online = true,
}) async {
  final services = await http.runWithClient(
    () => signedInServices(roles, style: UiStyle.guided),
    () => MockClient((request) async {
      if (!online) throw http.ClientException('sem rede');
      final data = request.url.path.endsWith('/identifiers')
          ? [
              _identifier('id-tag', 'VISUAL', 'visualTagNumber', '3950'),
              _identifier('id-chip', 'RFID', 'rfidCode', _oldChip),
            ]
          : const <Object>[];
      return http.Response(jsonEncode({'data': data}), 200);
    }),
  );
  await seedHerd(
    services,
    animals: [
      testAnimal('3950', rfid: _oldChip, weight: 401),
      testAnimal('4127', rfid: _otherChip),
    ],
  );
  return services;
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Future<void> _byKey(WidgetTester tester, String key) =>
    _tap(tester, find.byKey(ValueKey(key)));

/// Toca no desenho: com letra grande o meio do cartão pode ficar sob o rodapé.
Future<void> _picture(WidgetTester tester, String key) => _tap(
  tester,
  find.descendant(
    of: find.byKey(ValueKey(key)),
    matching: find.byType(Icon),
  ).first,
);

Future<void> _next(WidgetTester tester) => _byKey(tester, 'guided-next');

bool _canAdvance(WidgetTester tester) =>
    tester
        .widget<ButtonStyleButton>(
          find.byKey(const ValueKey('guided-next')),
        )
        .onPressed !=
    null;

Future<void> _scan(WidgetTester tester, String code) async {
  const keys = [
    LogicalKeyboardKey.digit0,
    LogicalKeyboardKey.digit1,
    LogicalKeyboardKey.digit2,
    LogicalKeyboardKey.digit3,
    LogicalKeyboardKey.digit4,
    LogicalKeyboardKey.digit5,
    LogicalKeyboardKey.digit6,
    LogicalKeyboardKey.digit7,
    LogicalKeyboardKey.digit8,
    LogicalKeyboardKey.digit9,
  ];
  for (final digit in code.split('')) {
    await tester.sendKeyEvent(keys[int.parse(digit)]);
  }
  await tester.sendKeyEvent(LogicalKeyboardKey.enter);
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('morte grava a causa tocada e a ficha perde os botões', (
    tester,
  ) async {
    final services = await _services(['PROD']);
    final animal = services.herd.byId('animal-3950')!;
    await tester.pumpWidget(appWith(services, DeathScreen(animal: animal)));
    await tester.pumpAndSettle();
    expect(_canAdvance(tester), isFalse);
    await _byKey(tester, 'death-cause-snake');
    await _next(tester);
    expect(find.text('Não dá para desfazer.'), findsOneWidget);
    expect(services.outbox.entries, isEmpty);
    await _next(tester);

    final entry = services.outbox.entries.single;
    expect(entry.envelope.eventType, 'DEATH');
    expect(entry.envelope.animalId, 'animal-3950');
    expect(entry.envelope.payload, {
      'causeCategory': 'ACCIDENT',
      'causeDetail': 'Picada de cobra',
    });

    await tester.pumpWidget(
      KeyedSubtree(
        key: UniqueKey(),
        child: appWith(services, AnimalScreen(animal: animal)),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Morreu'), findsWidgets);
    expect(find.byKey(const ValueKey('animal-action-weigh')), findsNothing);
    expect(find.byKey(const ValueKey('animal-action-death')), findsNothing);
  });

  testWidgets('morte é só do produtor ou veterinário', (tester) async {
    for (final (role, allowed) in [
      ('PROD', true),
      ('VETE', true),
      ('OPER', false),
      ('TECN', false),
    ]) {
      final session = await signedInSession([role]);
      expect(deathAccess.allows(session), allowed, reason: role);
    }
  });

  testWidgets('troca de brinco grava o vínculo antigo do mesmo tipo', (
    tester,
  ) async {
    final services = await _services(['PROD']);
    final animal = services.herd.byId('animal-3950')!;
    await tester.pumpWidget(
      appWith(services, ReidentificationScreen(animal: animal)),
    );
    await tester.pumpAndSettle();
    await _byKey(tester, 'swap-what-tag');
    await _next(tester);
    await _byKey(tester, 'swap-reason-fell');
    await _next(tester);
    for (final key in ['5', '0', '0', '1']) {
      await _byKey(tester, 'pad-$key');
    }
    await _next(tester);
    await _next(tester);

    expect(services.outbox.entries.single.envelope.payload, {
      'oldIdentifierId': 'id-tag',
      'newIdentifier': {'type': 'VISUAL', 'visualTagNumber': '5001'},
      'reason': 'LOST',
    });
    expect(services.herd.byId('animal-3950')!.visualTagNumber, '5001');
  });

  testWidgets('chip de outro animal não passa; chip novo grava', (
    tester,
  ) async {
    final services = await _services(['TECN']);
    final animal = services.herd.byId('animal-3950')!;
    await tester.pumpWidget(
      appWith(services, ReidentificationScreen(animal: animal)),
    );
    await tester.pumpAndSettle();
    await _byKey(tester, 'swap-what-chip');
    await _next(tester);
    await _byKey(tester, 'swap-reason-broke');
    await _next(tester);

    await _scan(tester, _otherChip);
    expect(find.textContaining('já é do brinco 4127'), findsOneWidget);
    expect(_canAdvance(tester), isFalse);

    await _scan(tester, _newChip);
    await _next(tester);
    await _next(tester);
    expect(services.outbox.entries.single.envelope.payload, {
      'oldIdentifierId': 'id-chip',
      'newIdentifier': {'type': 'RFID', 'rfidCode': _newChip},
      'reason': 'DAMAGED',
    });
    expect(services.herd.byId('animal-3950')!.rfidCode, _newChip);
  });

  testWidgets('sem internet não troca nada', (tester) async {
    final services = await _services(['PROD'], online: false);
    final animal = services.herd.byId('animal-3950')!;
    await tester.pumpWidget(
      appWith(services, ReidentificationScreen(animal: animal)),
    );
    await tester.pumpAndSettle();
    await _byKey(tester, 'swap-what-tag');
    expect(_canAdvance(tester), isFalse);
    expect(find.text('Sem internet não dá para trocar.'), findsOneWidget);
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('pelo Início: escolhe o animal e registra a morte', (
    tester,
  ) async {
    final services = await _services(['VETE']);
    await tester.pumpWidget(appWith(services, const DeathScreen()));
    await tester.pumpAndSettle();
    expect(_canAdvance(tester), isFalse);
    for (final key in ['3', '9', '5', '0']) {
      await _byKey(tester, 'pad-$key');
    }
    await _byKey(tester, 'animal-row-animal-3950');
    await _next(tester);
    await _byKey(tester, 'death-cause-unknown');
    await _next(tester);
    await _next(tester);
    final envelope = services.outbox.entries.single.envelope;
    expect(envelope.animalId, 'animal-3950');
    expect(envelope.payload, {'causeCategory': 'UNKNOWN'});
  });

  testWidgets('com troca na fila não usa o vínculo velho', (tester) async {
    final services = await _services(['PROD']);
    final animal = services.herd.byId('animal-3950')!;
    final queued = services.outbox.enqueue(
      kind: EventKind.reidentification,
      subjectId: animal.animalId,
      animalId: animal.animalId,
      subjectLabel: 'Brinco 3950',
      payload: const {},
    );
    await tester.pumpWidget(
      appWith(services, ReidentificationScreen(animal: animal)),
    );
    await tester.pumpAndSettle();
    await _byKey(tester, 'swap-what-tag');
    expect(_canAdvance(tester), isFalse);
    services.outbox.applyVerdict(
      queued.eventId,
      state: SyncState.acceptedByApi,
    );
    await _byKey(tester, 'swap-what-tag');
    expect(_canAdvance(tester), isFalse);
    await _tap(tester, find.text('Tentar de novo'));
    expect(_canAdvance(tester), isTrue);
  });

  testWidgets('cabe em 360x740 com letra 1,5', (tester) async {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final services = await _services(['PROD', 'TECN']);
    final animal = services.herd.byId('animal-3950')!;
    // A fonte quadrada do teste alarga a linha "Passo N de M" do GuidedSteps
    // (core/) até estourar. Só esse estouro é ignorado.
    final onError = FlutterError.onError;
    FlutterError.onError = (details) {
      final text = details.toString();
      if (text.contains('core/widgets/guided.dart') &&
          text.contains('overflowed by') &&
          text.contains('on the right')) {
        return;
      }
      onError?.call(details);
    };
    Future<void> show(Widget screen) async {
      await tester.pumpWidget(
        appWith(services, screen, textScaler: const TextScaler.linear(1.5)),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    }

    await show(AnimalScreen(animal: animal));
    await _byKey(tester, 'animal-details');
    expect(tester.takeException(), isNull);

    await show(DeathScreen(key: UniqueKey(), animal: animal));
    await _picture(tester, 'death-cause-other');
    await _next(tester);
    expect(find.text('Não dá para desfazer.'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await show(ReidentificationScreen(key: UniqueKey(), animal: animal));
    await _picture(tester, 'swap-what-chip');
    await _next(tester);
    await _picture(tester, 'swap-reason-unreadable');
    await _next(tester);
    await _scan(tester, _newChip);
    await _next(tester);
    expect(find.text('Chip novo'), findsOneWidget);
    expect(tester.takeException(), isNull);
    FlutterError.onError = onError;
  });

  test('dia em palavras', () {
    final now = DateTime(2026, 3, 13, 9);
    expect(dayInWords(DateTime(2026, 3, 13, 1), now: now), 'hoje');
    expect(dayInWords(DateTime(2026, 3, 12, 23), now: now), 'ontem');
    expect(dayInWords(DateTime(2026, 1, 2), now: now), '2 de janeiro');
    expect(dayInWords(DateTime(2025, 3, 12), now: now), '12 de março de 2025');
  });
}
