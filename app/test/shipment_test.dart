import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/shipment/shipment_screen.dart';

import 'support/test_session.dart';

http.Client api({String destination = 'property-1', bool empty = false}) =>
    MockClient((request) async {
      final list = request.url.path.endsWith('/shipments');
      return http.Response(
        jsonEncode(
          list
              ? {
                  'data': [
                    if (!empty)
                      {
                        'shipmentId': 'ship-1',
                        'status': 'DISPATCHED',
                        'animalCount': 3,
                        'receivedCount': 0,
                        'originName': 'Fazenda Boa Vista do Rio Grande',
                        'destinationName': 'Fazenda Teste',
                        'destinationPropertyId': destination,
                        'dispatchedAt': DateTime.now()
                            .subtract(const Duration(hours: 3))
                            .toIso8601String(),
                      },
                  ],
                }
              : {
                  'animals': [
                    for (final n in ['11', '22', '33'])
                      {'animalId': 'a$n', 'visualTagNumber': n},
                  ],
                },
        ),
        200,
      );
    });

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  Future<AppServices> open(
    WidgetTester tester,
    http.Client client, {
    Size size = const Size(412, 915),
    TextScaler? textScaler,
    RecordingVoice? voice,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final services = await signedInServices(
      ['OPER'],
      style: UiStyle.guided,
      voice: voice,
    );
    addTearDown(services.dispose);
    await tester.pumpWidget(
      appWith(services, ShipmentScreen(client: client), textScaler: textScaler),
    );
    await tester.pumpAndSettle();
    return services;
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  final next = find.byKey(const ValueKey('guided-next'));
  Finder pad(String key) => find.byKey(ValueKey('pad-$key'));

  testWidgets('chegaram todos: grava a lista inteira e não recebe de novo', (
    tester,
  ) async {
    final services = await open(tester, api());
    expect(find.text('Saiu há 3 horas'), findsOneWidget);
    await tap(tester, find.text('Receber gado'));
    expect(tester.widget<FilledButton>(next).onPressed, isNull);
    await tap(tester, pad('3'));
    await tap(tester, next);
    await tap(tester, next);

    final entry = services.outbox.entries.single;
    expect(entry.envelope.payload, {
      'shipmentId': 'ship-1',
      'readAnimalIds': ['a11', 'a22', 'a33'],
    });
    await tap(tester, find.text('Ver embarques'));
    expect(find.text('Chegou'), findsOneWidget);
    expect(find.text('Receber gado'), findsNothing);
  });

  testWidgets('animal repetido na resposta conta uma vez', (tester) async {
    final services = await open(
      tester,
      MockClient(
        (request) async => http.Response(
          jsonEncode(
            request.url.path.endsWith('/shipments')
                ? {
                    'data': [
                      {
                        'shipmentId': 'ship-1',
                        'status': 'DISPATCHED',
                        'animalCount': 2,
                        'destinationPropertyId': 'property-1',
                      },
                    ],
                  }
                : {
                    'animals': [
                      for (final n in ['11', '11', '22'])
                        {'animalId': 'a$n', 'visualTagNumber': n},
                    ],
                  },
          ),
          200,
        ),
      ),
    );
    await tap(tester, find.text('Receber gado'));
    expect(find.text('2'), findsWidgets);
    await tap(tester, pad('1'));
    await tap(tester, next);
    expect(find.byKey(const ValueKey('missing-a11')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('missing-a22')));
    await tap(tester, next);
    await tap(tester, next);
    expect(services.outbox.entries.single.envelope.payload['readAnimalIds'], [
      'a11',
    ]);
  });

  testWidgets('faltou um: só grava depois de apontar qual', (tester) async {
    final services = await open(tester, api());
    await tap(tester, find.text('Receber gado'));
    await tap(tester, pad('2'));
    await tap(tester, next);
    expect(tester.widget<FilledButton>(next).onPressed, isNull);
    await tap(tester, find.byKey(const ValueKey('missing-a22')));
    await tap(tester, next);
    await tap(tester, next);

    expect(services.outbox.entries.single.envelope.payload, {
      'shipmentId': 'ship-1',
      'readAnimalIds': ['a11', 'a33'],
    });
    await tap(tester, find.text('Ver embarques'));
    expect(find.text('Chegou com diferença'), findsOneWidget);
    expect(find.text('Faltou: 1. Confira no site.'), findsOneWidget);
  });

  testWidgets('veio a mais: não grava', (tester) async {
    final services = await open(tester, api());
    await tap(tester, find.text('Receber gado'));
    await tap(tester, pad('4'));
    await tap(tester, next);
    expect(find.text('Veio gado a mais'), findsOneWidget);
    expect(tester.widget<FilledButton>(next).onPressed, isNull);
    expect(services.outbox.entries, isEmpty);
  });

  testWidgets('destino é outra fazenda: não oferece receber', (tester) async {
    await open(tester, api(destination: 'property-9'));
    expect(find.text('Na estrada'), findsOneWidget);
    expect(find.text('Receber gado'), findsNothing);
  });

  testWidgets('sem internet não é o mesmo que vazio', (tester) async {
    final voice = RecordingVoice();
    await open(
      tester,
      MockClient((_) async => throw http.ClientException('offline')),
      voice: voice,
    );
    await tap(tester, find.text('Ouvir'));
    expect(voice.spoken.last, contains('Sem internet. Não sei'));
    expect(find.text('Sem internet. Não sei se tem embarque.'), findsOneWidget);
    expect(find.text('Nenhum embarque.'), findsNothing);
    expect(find.text('Embarque novo se monta no site.'), findsOneWidget);
  });

  testWidgets('em preparo fica fora do histórico; descartado não aparece', (
    tester,
  ) async {
    Map<String, Object?> row(String id, String status, {String? left}) => {
      'shipmentId': id,
      'status': status,
      'purpose': null,
      'animalCount': 2,
      'originPropertyId': 'property-1',
      'originName': 'Fazenda Teste',
      'dispatchedAt': left,
    };
    await open(
      tester,
      MockClient(
        (request) async => http.Response(
          jsonEncode({
            'data': request.url.path.endsWith('/shipments')
                ? [
                    row('velho', 'RECEIVED', left: '2026-07-01T12:00:00Z'),
                    row('jogado', 'CANCELLED'),
                    row('voltou', 'CANCELLED', left: '2026-07-01T12:00:00Z'),
                    row('pasta', 'DRAFT'),
                    row('indo', 'DISPATCHED', left: '2026-07-02T12:00:00Z'),
                  ]
                : {'animals': <Object>[]},
          }),
          200,
        ),
      ),
      size: const Size(412, 4000),
    );
    double top(Finder finder) => tester.getTopLeft(finder).dy;
    Finder card(String id) => find.byKey(ValueKey('trip-$id'));

    expect(card('jogado'), findsNothing);
    final order = [
      find.text('NA ESTRADA'),
      card('indo'),
      find.text('EM PREPARO'),
      card('pasta'),
      find.text('JÁ PASSARAM'),
      card('velho'),
    ].map(top).toList();
    expect(order, [...order]..sort());
    expect(top(card('voltou')), greaterThan(top(card('velho'))));
    expect(
      find.descendant(of: card('pasta'), matching: find.text('Em preparo')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('load-pasta')), findsOneWidget);
    expect(find.byKey(const ValueKey('load-velho')), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('vazio de verdade', (tester) async {
    await open(tester, api(empty: true));
    expect(find.text('Nenhum embarque.'), findsOneWidget);
  });

  testWidgets('360x740 com fonte 1.5 sem estourar', (tester) async {
    await open(
      tester,
      api(),
      size: const Size(360, 740),
      textScaler: const TextScaler.linear(1.5),
    );
    await tap(tester, find.text('Receber gado'));
    await tap(tester, pad('2'));
    await tap(tester, next);
    await tap(tester, find.byKey(const ValueKey('missing-a22')));
    await tap(tester, next);
    expect(find.text('Confere?'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
