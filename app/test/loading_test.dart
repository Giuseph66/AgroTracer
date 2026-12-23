import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/ear_tag.dart';
import 'package:traceagro_app/core/widgets/guided.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/shipment/loading_screen.dart';

import 'support/fake_api.dart' show phone, tap;
import 'support/test_session.dart';

const _chipA = '076000000000011';
const _chipB = '999000000000022';

/// Embarques que saem daqui, com os animais de cada um.
class _Api {
  _Api({this.purpose = 'VENDA', this.trips = 1, this.drafts = 0});

  final String purpose;
  final int trips;

  /// Embarques em preparo (`draft-1`...), sem destino ainda.
  final int drafts;

  /// Brincos de quem está na lista; o site muda a do embarque em preparo.
  List<String> tags = ['11', '22', '33'];
  bool offline = false;

  late final client = MockClient((request) async {
    if (offline) throw http.ClientException('Failed to fetch');
    final path = request.url.path;
    http.Response json(Object body) => http.Response(jsonEncode(body), 200);
    if (path.endsWith('/shipments')) {
      return json({
        'data': [
          for (var i = 1; i <= trips; i++)
            {
              'shipmentId': 'ship-$i',
              'status': 'DISPATCHED',
              'purpose': purpose,
              'animalCount': 3,
              'originPropertyId': 'property-1',
              'originName': 'Fazenda Teste',
              'destinationName': 'Frigorífico Central do Vale $i',
            },
          for (var i = 1; i <= drafts; i++)
            {
              'shipmentId': 'draft-$i',
              'status': 'DRAFT',
              'animalCount': tags.length,
              'originPropertyId': 'property-1',
              'vehiclePlate': 'ABC1D2$i',
            },
          {
            'shipmentId': 'chegando',
            'status': 'DISPATCHED',
            'animalCount': 1,
            'originPropertyId': 'outra',
            'destinationPropertyId': 'property-1',
          },
        ],
      });
    }
    return json({
      'animals': [
        for (final tag in tags)
          {
            'animalId': 'animal-$tag',
            'visualTagNumber': tag,
            if (tag == '11') ...{
              'rfidCode': _chipA,
              'secondaryRfidCode': _chipB,
            },
          },
      ],
    });
  });
}

Finder _key(String name) => find.byKey(ValueKey(name));

Finder get _counter => _key('loading-counter');

String _count(WidgetTester tester) => tester.widget<Text>(_counter).data!;

/// Rebanho com o 22 em carência; os três já estão em viagem no sistema.
Future<AppServices> _services(
  WidgetTester tester, {
  UiStyle style = UiStyle.guided,
  RecordingVoice? voice,
  List<String> roles = const ['OPER'],
}) async {
  final services = await signedInServices(roles, style: style, voice: voice);
  addTearDown(services.dispose);
  await services.voice.init();
  final until = DateTime.now().add(const Duration(days: 9)).toIso8601String();
  await seedHerd(
    services,
    animals: [
      testAnimal('11', status: 'inTransit'),
      {...testAnimal('22', status: 'inTransit'), 'withdrawalUntil': until},
      testAnimal('33', status: 'inTransit'),
      testAnimal('99', rfid: '076000000000099'),
    ],
  );
  return services;
}

Future<void> _pump(
  WidgetTester tester,
  AppServices services,
  _Api api, {
  TextScaler? textScaler,
}) async {
  // Recomeça do zero, como quem saiu e voltou.
  await tester.pumpWidget(const SizedBox());
  await tester.pumpWidget(
    appWith(
      services,
      LoadingScreen(key: UniqueKey(), client: api.client),
      textScaler: textScaler,
    ),
  );
  await tester.pumpAndSettle();
}

Future<AppServices> _open(
  WidgetTester tester,
  _Api api, {
  UiStyle style = UiStyle.guided,
  RecordingVoice? voice,
  Size size = const Size(412, 915),
  TextScaler? textScaler,
}) async {
  phone(tester, size);
  final services = await _services(tester, style: style, voice: voice);
  await _pump(tester, services, api, textScaler: textScaler);
  return services;
}

/// Leitor em modo teclado: dígitos e Enter.
Future<void> _scan(WidgetTester tester, String code) async {
  for (final digit in code.split('')) {
    await tester.sendKeyEvent(
      LogicalKeyboardKey(LogicalKeyboardKey.digit0.keyId + int.parse(digit)),
      character: digit,
    );
  }
  await tester.sendKeyEvent(LogicalKeyboardKey.enter);
  await tester.pumpAndSettle();
}

Future<void> _type(WidgetTester tester, String tag) async {
  for (final digit in tag.split('')) {
    await tap(tester, _key('pad-$digit'));
  }
  await tap(tester, _key('loading-check'));
}

Finder _verdict(String name) => _key('loading-verdict-$name');

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({Voice.storageKey: true}));
  tearDown(UiStyle.standard.apply);

  testWidgets('um embarque só entra direto e responde a cada animal', (
    tester,
  ) async {
    final voice = RecordingVoice();
    final services = await _open(tester, _Api(), voice: voice);
    expect(_count(tester), '0 de 3');
    expect(
      tester.widget<GuidedFootButton>(_key('loading-finish')).onPressed,
      isNull,
    );

    // Segundo chip do brinco vale o mesmo animal.
    await _scan(tester, _chipB);
    expect(_verdict('ok'), findsOneWidget);
    expect(find.text('Certo'), findsOneWidget);
    expect(_count(tester), '1 de 3');
    expect(voice.spoken.last, contains('1 de 3'));

    // O leitor repete enquanto o boi está na frente: "Certo" não some.
    final said = voice.spoken.length;
    await _scan(tester, _chipB);
    await _scan(tester, _chipA);
    expect(_verdict('ok'), findsOneWidget);
    expect(voice.spoken, hasLength(said));

    // O próximo é lido sem tocar em nada.
    await _scan(tester, '076000000000099');
    expect(_verdict('wrong'), findsOneWidget);
    expect(find.text('Não é deste embarque'), findsOneWidget);
    expect(_count(tester), '1 de 3');

    await _scan(tester, _chipA);
    expect(_verdict('again'), findsOneWidget);
    expect(_count(tester), '1 de 3');

    // Venda: carência avisa e conta.
    await tap(tester, _key('loading-next'));
    await _type(tester, '22');
    expect(_verdict('warned'), findsOneWidget);
    expect(_count(tester), '2 de 3');
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('abate: carência barra e o animal continua faltando', (
    tester,
  ) async {
    final services = await _open(tester, _Api(purpose: 'ABATE'));
    await _type(tester, '22');
    expect(_verdict('blocked'), findsOneWidget);
    expect(_key('loading-undo'), findsNothing);
    expect(_count(tester), '0 de 3');
    await tap(tester, _key('loading-next'));
    await tap(tester, _key('loading-missing'));
    expect(find.text('Faltam 3'), findsOneWidget);
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('"Não subiu" desfaz a leitura errada', (tester) async {
    await _open(tester, _Api());
    await _type(tester, '33');
    expect(_count(tester), '1 de 3');
    await tap(tester, _key('loading-undo'));
    expect(_count(tester), '0 de 3');
  });

  testWidgets('sair no meio guarda a contagem; sem internet continua', (
    tester,
  ) async {
    final api = _Api();
    final services = await _open(tester, api);
    await _type(tester, '11');
    api.offline = true;
    await _pump(tester, services, api);
    expect(_count(tester), '1 de 3');
    await _type(tester, '33');
    expect(_count(tester), '2 de 3');
    await tap(tester, _key('loading-next'));

    await tap(tester, _key('loading-finish'));
    expect(find.text('Faltam 1'), findsOneWidget);
    await tap(tester, _key('loading-send'));

    final entry = services.outbox.entries.single;
    expect(entry.kind, EventKind.shipmentCheckpoint);
    expect(entry.envelope.subjectType, 'SHIPMENT');
    expect(entry.envelope.subjectId, 'ship-1');
    expect(entry.envelope.payload, {
      'shipmentId': 'ship-1',
      'kind': 'LOADED',
      'place': 'Fazenda Teste',
      'note': 'Faltou: 22',
      'loadedCount': 2,
      'expectedCount': 3,
      'animalIds': ['animal-11', 'animal-33'],
    });
    expect(find.text('Conferido'), findsOneWidget);

    await _pump(tester, services, api);
    expect(find.text('Já foi conferido'), findsOneWidget);
    await tap(tester, _key('loading-redo'));
    expect(_count(tester), '0 de 3');
  });

  testWidgets('todos subiram: sem nota', (tester) async {
    final services = await _open(tester, _Api());
    for (final tag in ['11', '22', '33']) {
      await _type(tester, tag);
      await tap(tester, _key('loading-next'));
    }
    await tap(tester, _key('loading-finish'));
    await tap(tester, _key('loading-send'));
    final payload = services.outbox.entries.single.envelope.payload;
    expect(payload.containsKey('note'), isFalse);
    expect(payload['loadedCount'], 3);
  });

  testWidgets('dois embarques: escolhe, e cada um conta o seu', (tester) async {
    await _open(tester, _Api(trips: 2));
    expect(find.text('Qual caminhão?'), findsOneWidget);
    // O que vem para cá não se carrega.
    expect(_key('loading-trip-chegando'), findsNothing);
    await tap(tester, _key('loading-trip-ship-2'));
    await _type(tester, '11');
    await tap(tester, _key('loading-next'));
    await tap(tester, _key('guided-appbar-back'));
    await tap(tester, _key('loading-trip-ship-1'));
    expect(_count(tester), '0 de 3');
  });

  testWidgets('em preparo é o caso principal: vem antes do que já saiu', (
    tester,
  ) async {
    final services = await _open(tester, _Api(drafts: 1));
    final draft = _key('loading-trip-draft-1');
    expect(
      tester.getTopLeft(draft).dy,
      lessThan(tester.getTopLeft(_key('loading-trip-ship-1')).dy),
    );
    expect(find.text('Caminhão sem destino'), findsOneWidget);
    expect(find.text('Em preparo · 3 animais · Placa ABC1D21'), findsOneWidget);
    expect(find.text('Já saiu · 3 animais'), findsOneWidget);
    await tap(tester, draft);
    await _type(tester, '33');
    await tap(tester, _key('loading-next'));
    await tap(tester, _key('loading-finish'));
    await tap(tester, _key('loading-send'));
    final payload = services.outbox.entries.single.envelope.payload;
    expect(payload['shipmentId'], 'draft-1');
    expect(payload['animalIds'], ['animal-33']);
    expect(find.textContaining('A saída se registra no site.'), findsOneWidget);
  });

  // A API anula a conferência quando a lista muda (`animals_changed_at`).
  testWidgets('lista do embarque em preparo mudou: confere de novo', (
    tester,
  ) async {
    final api = _Api(trips: 0, drafts: 1)..tags = ['11'];
    final services = await _open(tester, api);
    await _type(tester, '11');
    await tap(tester, _key('loading-next'));
    await tap(tester, _key('loading-finish'));
    await tap(tester, _key('loading-send'));
    await _pump(tester, services, api);
    expect(find.text('Já foi conferido'), findsOneWidget);

    api.tags = ['11', '22'];
    await _pump(tester, services, api);
    expect(find.text('Já foi conferido'), findsNothing);
    expect(
      find.text('A lista mudou no site. Confira de novo.'),
      findsOneWidget,
    );
    // Quem já subiu continua contado.
    expect(_count(tester), '1 de 2');
  });

  testWidgets('embarque em preparo ainda sem animais', (tester) async {
    await _open(tester, _Api(trips: 0, drafts: 1)..tags = []);
    expect(find.text('A lista deste caminhão está vazia'), findsOneWidget);
    expect(_counter, findsNothing);
  });

  testWidgets('sem nunca ter baixado não diz que não tem caminhão', (
    tester,
  ) async {
    final api = _Api()..offline = true;
    await _open(tester, api);
    expect(find.text('Ainda não sei'), findsOneWidget);
    expect(find.text('Nenhum caminhão para carregar'), findsNothing);
    api.offline = false;
    await tap(tester, _key('loading-retry'));
    expect(_count(tester), '0 de 3');
  });

  testWidgets('nenhum saindo daqui', (tester) async {
    await _open(tester, _Api(trips: 0));
    expect(find.text('Nenhum caminhão para carregar'), findsOneWidget);
  });

  testWidgets('quem não é da equipe da fazenda não carrega', (tester) async {
    phone(tester);
    final services = await _services(tester, roles: ['TRAN']);
    await _pump(tester, services, _Api());
    expect(find.text('Não dá para carregar'), findsOneWidget);
  });

  testWidgets('número que não é do embarque aparece inteiro', (tester) async {
    final voice = RecordingVoice();
    await _open(tester, _Api(), voice: voice);
    await _type(tester, '41270');
    expect(_verdict('wrong'), findsOneWidget);
    expect(find.text('41270'), findsOneWidget);
    expect(voice.spoken.last, contains('Brinco 4 1 2 7 0'));
  });

  testWidgets('chip desconhecido não vira número de brinco', (tester) async {
    final voice = RecordingVoice();
    await _open(tester, _Api(), voice: voice);
    await _scan(tester, '076000000001234');
    expect(find.text('Chip final 1234'), findsOneWidget);
    expect(find.byType(EarTag), findsNothing);
    expect(voice.spoken.last, contains('Chip final 1 2 3 4'));
    expect(voice.spoken.last, isNot(contains('Brinco')));
  });

  test('nota dos que faltaram cabe em 300 letras sem cortar brinco', () {
    expect(missingNote(const []), isNull);
    final note = missingNote([for (var i = 0; i < 200; i++) '${1000 + i}'])!;
    expect(note.length, lessThanOrEqualTo(300));
    expect(note, endsWith(', …'));
    for (final part
        in note.substring('Faltou: '.length, note.length - 3).split(', ')) {
      expect(part, hasLength(4));
    }
  });

  testWidgets('em 360×640 o teclado inteiro aparece sem rolar', (tester) async {
    await _open(tester, _Api(), size: const Size(360, 640));
    // "Terminar" partia no meio da palavra ("Termina / r").
    expect(
      tester.renderObject<RenderParagraph>(find.text('Terminar')).maxLines,
      1,
    );
    final footer = tester.getRect(_key('loading-finish'));
    for (final key in ['pad-1', 'pad-0', 'pad-erase']) {
      expect(tester.getRect(_key(key)).bottom, lessThan(footer.top));
    }
  });

  for (final style in UiStyle.values) {
    testWidgets('cabe em 360×640 com letra grande (${style.name})', (
      tester,
    ) async {
      await _open(
        tester,
        _Api(purpose: 'ABATE'),
        style: style,
        size: const Size(360, 640),
        textScaler: const TextScaler.linear(1.8),
      );
      expect(tester.takeException(), isNull);
      await _scan(tester, '076000000000099');
      expect(tester.takeException(), isNull);
      await _scan(tester, _chipA);
      expect(tester.takeException(), isNull);
      await tap(tester, _key('loading-next'));
      await tap(tester, _key('loading-missing'));
      expect(tester.takeException(), isNull);
      await tap(tester, _key('loading-back'));
      await tap(tester, _key('loading-finish'));
      expect(tester.takeException(), isNull);
    });
  }
}
