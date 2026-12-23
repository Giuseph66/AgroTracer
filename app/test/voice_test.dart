import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/core/widgets/guided.dart';

import 'support/fake_api.dart' show phone;
import 'support/test_session.dart';

/// Voz que lê uma frase por vez, no passo do teste.
class _SlowVoice implements VoiceEngine {
  final spoken = <String>[];
  Completer<void>? _phrase;
  int _reading = 0;

  void finishPhrase() => _phrase?.complete();

  @override
  Future<void> speak(String text, {ValueChanged<String>? onPhrase}) async {
    final reading = ++_reading;
    for (final phrase in phrasesOf(text)) {
      if (reading != _reading) return;
      spoken.add(phrase);
      onPhrase?.call(phrase);
      await (_phrase = Completer<void>()).future;
    }
  }

  @override
  Future<void> stop() async {
    _reading++;
    if (!(_phrase?.isCompleted ?? true)) _phrase!.complete();
  }
}

/// O que está destacado agora, pelo texto; nulo é o conteúdo da tela.
List<String?> _marked(WidgetTester tester) => [
  for (final e in find.byType(ReadAloud).evaluate())
    if (tester
            .widget<CustomPaint>(
              find
                  .descendant(
                    of: find.byWidget(e.widget),
                    matching: find.byType(CustomPaint),
                  )
                  .first,
            )
            .foregroundPainter !=
        null)
      (e.widget as ReadAloud).text,
];

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  test('sem pedir, o app fica calado; no "Ouvir", fala', () async {
    final engine = RecordingVoice();
    final voice = Voice(engine: engine);
    await voice.init();
    voice.announce('Digite o código.');
    await voice.speak('Este código não serve.');
    expect(engine.spoken, isEmpty);

    await voice.speak('Digite o código.', asked: true);
    expect(engine.spoken, ['Digite o código.']);
  });

  test('separa por frase sem partir número nem abreviar', () {
    expect(phrasesOf('Bezerra. Brinco 4 1 2 7. Pesou 30,5 quilos. Certo?'), [
      'Bezerra.',
      'Brinco 4 1 2 7.',
      'Pesou 30,5 quilos.',
      'Certo?',
    ]);
  });

  testWidgets('"Ouvir" vira "Parar" e o destaque acompanha a leitura', (
    tester,
  ) async {
    phone(tester);
    final engine = _SlowVoice();
    final base = await signedInSession(['OPER']);
    final services = AppServices(
      session: base,
      voice: Voice(engine: engine, autoByDefault: true),
    );
    addTearDown(services.dispose);
    await services.voice.setAuto(false);
    await tester.pumpWidget(
      appWith(
        services,
        GuidedPage(
          title: 'Teste',
          question: 'O que fazer?',
          speech: 'O que fazer? Pesar. Encoste o leitor no brinco.',
          children: [
            GuidedRow(icon: Icons.scale, label: 'Pesar', onTap: () {}),
            GuidedRow(icon: Icons.sell, label: 'Vacinar', onTap: () {}),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Ouvir'), findsOneWidget);
    expect(_marked(tester), isEmpty);
    final place = tester.getRect(find.text('Pesar'));

    await tester.tap(find.text('Ouvir'));
    await tester.pumpAndSettle();
    expect(find.text('Parar'), findsOneWidget);
    expect(_marked(tester), ['O que fazer?']);

    engine.finishPhrase();
    await tester.pumpAndSettle();
    expect(_marked(tester), ['Pesar']);
    expect(tester.getRect(find.text('Pesar')), place);

    // Instrução que não está escrita na tela: destaca o conteúdo.
    engine.finishPhrase();
    await tester.pumpAndSettle();
    expect(_marked(tester), [null]);

    engine.finishPhrase();
    await tester.pumpAndSettle();
    expect(find.text('Ouvir'), findsOneWidget);
    expect(_marked(tester), isEmpty);

    // Parar no meio corta também as frases que faltavam.
    engine.spoken.clear();
    await tester.tap(find.text('Ouvir'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Parar'));
    await tester.pumpAndSettle();
    expect(engine.spoken, ['O que fazer?']);
    expect(find.text('Ouvir'), findsOneWidget);
    expect(_marked(tester), isEmpty);
  });

  testWidgets('sair da tela cala a leitura dela', (tester) async {
    phone(tester);
    final engine = _SlowVoice();
    final services = AppServices(
      session: await signedInSession(['OPER']),
      voice: Voice(engine: engine, autoByDefault: true),
    );
    addTearDown(services.dispose);
    await services.voice.init();
    await tester.pumpWidget(
      appWith(
        services,
        Builder(
          builder: (context) => TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => const GuidedPage(
                  title: 'Teste',
                  question: 'Quem é a mãe?',
                  hint: 'Passe o leitor',
                  children: [],
                ),
              ),
            ),
            child: const Text('Abrir'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Abrir'));
    await tester.pumpAndSettle();
    expect(services.voice.speaking, isTrue);
    await tester.tap(find.byKey(const ValueKey('guided-appbar-back')));
    await tester.pumpAndSettle();
    expect(services.voice.speaking, isFalse);
    expect(engine.spoken, ['Quem é a mãe?']);
  });
}
