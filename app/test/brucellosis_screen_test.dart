import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/pass/brucellosis_screen.dart';
import 'package:traceagro_app/features/pass/pass_screen.dart';

import 'support/fake_api.dart' show phone, tap;
import 'support/test_session.dart';

const _vaccine = {
  'code': 'B19',
  'name': 'Brucelose B19',
  'kind': 'VACCINE',
  'target': 'BRUCELLOSIS',
};
const _other = {'code': 'RB51', 'name': 'RB51', 'target': 'BRUCELLOSIS'};
const _plain = {'code': 'IVM', 'name': 'Ivermectina'};

final _now = DateTime.now();
final _today = DateTime(_now.year, _now.month, _now.day);

/// Quem completa [months] meses hoje (ou completou há um dia, quando o mês
/// curto não deixa cair exatamente hoje).
DateTime _born(int months) {
  var day = DateTime(_today.year, _today.month - months, _today.day);
  while (completedMonths(day, _today) < months) {
    day = DateTime(day.year, day.month, day.day - 1);
  }
  return day;
}

Map<String, Object?> _animal(
  String tag, {
  DateTime? birth,
  String sex = 'F',
  int? ageMonths,
  String? dose,
}) => {
  ...testAnimal(tag, sex: sex),
  'ageMonths': ageMonths,
  'birthDate': birth?.toIso8601String().substring(0, 10),
  'brucellosisVaccinatedAt': dose,
};

Future<AppServices> _open(
  WidgetTester tester, {
  List<String> roles = const ['TECN'],
  List<Map<String, Object?>>? animals,
  List<Map<String, Object?>> products = const [_vaccine, _plain],
  Size size = const Size(412, 1800),
  TextScaler? textScaler,
  UiStyle style = UiStyle.guided,
}) async {
  phone(tester, size);
  final services = await signedInServices(roles, style: style);
  addTearDown(services.dispose);
  await seedHerd(
    services,
    animals:
        animals ??
        [
          _animal('11', birth: _born(4)),
          _animal('22', birth: _born(7)),
          _animal('33', birth: _born(3)),
          _animal('44', birth: _born(9)),
          _animal('55'),
          _animal('66', birth: _born(5), sex: 'M'),
          _animal('77', birth: _born(5), dose: '2026-01-01T12:00:00Z'),
          _animal('88', birth: _born(1)),
        ],
    vetProducts: products,
  );
  await tester.pumpWidget(
    appWith(services, const BrucellosisScreen(), textScaler: textScaler),
  );
  await tester.pumpAndSettle();
  return services;
}

Finder _key(String key) => find.byKey(ValueKey(key));
Finder _due(String tag) => _key('bruc-due-animal-$tag');
final _button = _key('bruc-vaccinate');

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  testWidgets('separa por prazo, a mais urgente primeiro', (tester) async {
    await _open(tester);
    final order = [
      for (final tag in ['22', '11', '33']) tester.getTopLeft(_due(tag)).dy,
    ];
    expect(order, orderedEquals([...order]..sort()));
    for (final tag in ['44', '55', '66', '77', '88']) {
      expect(_due(tag), findsNothing, reason: tag);
    }
    expect(find.text('Passou da idade (1)'), findsOneWidget);
    expect(find.text('Sem data de nascimento (1)'), findsOneWidget);
    expect(
      find.text('Quem aplica é veterinário ou vacinador cadastrado.'),
      findsOneWidget,
    );
  });

  testWidgets('bordas: 3 meses exatos entra, 8 meses exatos saiu', (
    tester,
  ) async {
    // A primeira data depois de quem já completou 8 que ainda está na idade.
    var almost = _born(8);
    while (!inBrucellosisAge(almost, _today)) {
      almost = DateTime(almost.year, almost.month, almost.day + 1);
    }
    await _open(
      tester,
      animals: [
        _animal('11', birth: _born(3)),
        _animal('22', birth: _born(8)),
        _animal('33', birth: almost),
      ],
    );
    expect(_due('11'), findsOneWidget);
    expect(_due('22'), findsNothing);
    expect(find.text('Passou da idade (1)'), findsOneWidget);
    expect(find.text('Último dia: hoje'), findsOneWidget);
  });

  testWidgets('cache antigo pede internet em vez de dizer sem data', (
    tester,
  ) async {
    await _open(tester, animals: [_animal('11', ageMonths: 5)]);
    expect(
      find.text(
        'Ligue a internet uma vez para atualizar as datas de nascimento.',
      ),
      findsOneWidget,
    );
    expect(find.textContaining('Sem data de nascimento'), findsNothing);
    expect(find.text('Nenhuma bezerra para vacinar agora.'), findsNothing);
  });

  testWidgets('sem rebanho diz que não sabe', (tester) async {
    await _open(tester, animals: []);
    expect(
      find.textContaining('ainda não chegou neste aparelho'),
      findsOneWidget,
    );
    expect(_button, findsNothing);
  });

  testWidgets('carregando e fazenda sem animais não parecem sem internet', (
    tester,
  ) async {
    phone(tester);
    final answer = Completer<void>();
    final services = AppServices(
      session: await signedInSession(['TECN']),
      voice: Voice(engine: RecordingVoice(), autoByDefault: true),
      client: MockClient((request) async {
        await answer.future;
        return http.Response(jsonEncode({'data': <Object>[]}), 200);
      }),
    );
    addTearDown(services.dispose);
    await services.ui.init();
    final refresh = services.herd.refresh();
    await tester.pumpWidget(appWith(services, const BrucellosisScreen()));
    await tester.pump();
    expect(find.text('Carregando os animais...'), findsOneWidget);
    expect(find.byIcon(Icons.cloud_off_outlined), findsNothing);

    answer.complete();
    await refresh;
    await tester.pumpAndSettle();
    expect(find.text('Nenhum animal nesta fazenda.'), findsOneWidget);
    expect(find.byIcon(Icons.cloud_off_outlined), findsNothing);
  });

  testWidgets('sem bezerra na idade diz que está vazio', (tester) async {
    await _open(tester, animals: [_animal('11', birth: _born(1))]);
    expect(find.text('Nenhuma bezerra para vacinar agora.'), findsOneWidget);
  });

  testWidgets('dose na fila conta; recusada volta para a lista', (
    tester,
  ) async {
    final services = await _open(tester);
    final entry = services.outbox.enqueue(
      kind: EventKind.vaccination,
      subjectId: 'animal-11',
      animalId: 'animal-11',
      subjectLabel: 'Brinco 11',
      payload: {'productRef': 'B19'},
    );
    await tester.pumpAndSettle();
    expect(_due('11'), findsNothing);

    services.outbox.applyVerdict(entry.eventId, state: SyncState.rejectedByApi);
    await tester.pumpAndSettle();
    expect(_due('11'), findsOneWidget);
  });

  testWidgets('só quem pode vacinar vê o botão', (tester) async {
    await _open(tester, roles: ['OPER']);
    expect(_due('11'), findsOneWidget);
    expect(_button, findsNothing);
  });

  testWidgets('sem produto marcado manda marcar no site', (tester) async {
    final services = await _open(tester, products: [_plain]);
    expect(_button, findsNothing);
    // Só o cache: não dá para afirmar que falta marcar.
    expect(
      find.textContaining('A lista de vacinas não está atualizada'),
      findsOneWidget,
    );
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('catálogo baixado sem vacina marcada manda marcar no site', (
    tester,
  ) async {
    phone(tester);
    final services = AppServices(
      session: await signedInSession(['TECN']),
      voice: Voice(engine: RecordingVoice(), autoByDefault: true),
      client: MockClient((request) async {
        final path = request.url.path;
        final data = path.endsWith('/animals')
            ? [
                {
                  'animalId': 'a1',
                  'visualTagNumber': '11',
                  'sex': 'F',
                  'birthDate': _born(4).toIso8601String(),
                },
              ]
            : path.endsWith('/vet-products')
            ? [_plain]
            : <Object>[];
        return http.Response(jsonEncode({'data': data}), 200);
      }),
    );
    addTearDown(services.dispose);
    await services.ui.init();
    await services.herd.refresh();
    await tester.pumpWidget(appWith(services, const BrucellosisScreen()));
    await tester.pumpAndSettle();
    expect(
      find.text(
        'Falta marcar a vacina de brucelose no site, em Vacinas e remédios.',
      ),
      findsOneWidget,
    );
    expect(_key('bruc-due-a1'), findsOneWidget);
    expect(_button, findsNothing);
  });

  testWidgets('vacinar agora: passada só com a lista, até gravar', (
    tester,
  ) async {
    final services = await _open(tester);
    await tap(tester, _button);
    final pass = tester.widget<PassScreen>(find.byType(PassScreen));
    expect(pass.services, {PassService.vaccinate, PassService.official});
    expect(pass.product!.code, 'B19');
    expect(pass.animals!.map((a) => a.visualTagNumber), ['22', '11', '33']);

    for (final key in ['pad-2', 'guided-next', 'pass-route-SC']) {
      await tap(tester, _key(key));
    }
    await tap(tester, _key('guided-next'));
    await tap(tester, _key('guided-next'));
    expect(find.text('Faltam 3 animais.'), findsOneWidget);
    for (final key in ['pad-2', 'pad-2', 'animal-row-animal-22']) {
      await tap(tester, _key(key));
    }
    await tap(tester, _key('pass-official-skip'));
    await tap(tester, _key('guided-next'));
    await tap(tester, _key('guided-next'));

    final entry = services.outbox.entries.single;
    expect(entry.kind, EventKind.vaccination);
    expect(entry.envelope.payload['productRef'], 'B19');
    expect(find.text('Faltam 2 animais.'), findsOneWidget);

    await tap(tester, _key('pass-finish'));
    await tap(tester, _key('guided-done-home'));
  });

  testWidgets('dois produtos: pergunta qual', (tester) async {
    await _open(tester, products: [_vaccine, _other], roles: ['VETE']);
    await tap(tester, _button);
    expect(find.text('Qual vacina?'), findsOneWidget);
    await tap(tester, _key('bruc-product-RB51'));
    final pass = tester.widget<PassScreen>(find.byType(PassScreen));
    expect(pass.product!.code, 'RB51');
    // VETE não coloca número oficial pelo app.
    expect(pass.services, {PassService.vaccinate});
  });

  for (final style in UiStyle.values) {
    for (final scale in [1.0, 2.0]) {
      testWidgets('360×640 sem estouro: ${style.name}, letra $scale', (
        tester,
      ) async {
        await _open(
          tester,
          size: const Size(360, 640),
          textScaler: TextScaler.linear(scale),
          style: style,
        );
        expect(_button.hitTestable(), findsOneWidget);
        await tester.scrollUntilVisible(
          _key('bruc-no-birth'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        expect(tester.takeException(), isNull);
        for (final scrollable in tester.widgetList<Scrollable>(
          find.byType(Scrollable),
        )) {
          expect(axisDirectionToAxis(scrollable.axisDirection), Axis.vertical);
        }
      });
    }
  }
}
