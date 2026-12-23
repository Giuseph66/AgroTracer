import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/shell_tabs.dart';
import 'package:traceagro_app/core/ui_profile/ui_action.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/animal/animal_screen.dart';
import 'package:traceagro_app/features/animals/animals_screen.dart';
import 'package:traceagro_app/features/birth/birth_screen.dart';
import 'package:traceagro_app/features/read/read_screen.dart';
import 'package:traceagro_app/features/shipment/shipment_screen.dart';
import 'package:traceagro_app/features/weighing/weighing_screen.dart';
import 'package:traceagro_app/main.dart';

import 'support/test_session.dart';

/// Celular e tablet de 10 a 11 polegadas, em pé e deitados, nos três estilos e
/// com a letra do sistema em 1,3: nada estoura e, onde há teclado, ele e o
/// botão de avançar ficam inteiros na tela.
const _sizes = [
  Size(800, 1280),
  Size(1280, 800),
  Size(390, 844),
  Size(844, 390),
];
const _scale = TextScaler.linear(1.3);

final _api = MockClient((request) async {
  final list = request.url.path.endsWith('/shipments');
  return http.Response(
    jsonEncode(
      list
          ? {
              'data': [
                for (final id in ['ship-1', 'ship-2'])
                  {
                    'shipmentId': id,
                    'status': 'DISPATCHED',
                    'animalCount': 3,
                    'originName': 'Fazenda Boa Vista do Rio Grande',
                    'destinationName': 'Fazenda Teste',
                    'destinationPropertyId': 'property-1',
                    'dispatchedAt': '2026-12-22T08:00:00Z',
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

Finder _key(String key) => find.byKey(ValueKey(key));

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

/// Sem rolar: todas as teclas respondem ao toque e não ficam sob o rodapé.
void _padFits(WidgetTester tester, Size size, {bool footer = true}) {
  for (final key in ['0', '1', '3', '7', '9', 'erase']) {
    final pad = _key('pad-$key');
    expect(pad.hitTestable(), findsOneWidget, reason: 'tecla $key em $size');
    expect(tester.getSize(pad).height, greaterThanOrEqualTo(56));
    final bottom = tester.getBottomLeft(pad).dy;
    expect(bottom, lessThanOrEqualTo(size.height), reason: '$key em $size');
    if (!footer) continue;
    expect(
      bottom,
      lessThanOrEqualTo(tester.getTopLeft(_key('guided-next')).dy),
      reason: 'tecla $key atrás do rodapé em $size',
    );
  }
  if (footer) expect(_key('guided-next').hitTestable(), findsOneWidget);
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  Future<AppServices> open(
    WidgetTester tester,
    Size size,
    UiStyle style,
    Widget screen, {
    Widget Function(AppServices services)? build,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final services = await signedInServices(['OPER'], style: style);
    addTearDown(services.dispose);
    await seedHerd(
      services,
      animals: [
        for (var i = 0; i < 7; i++)
          testAnimal(
            '420$i',
            weight: 300,
            paddockId: 'p1',
            rfid: '98200012345678$i',
          ),
        testAnimal('9999', status: 'closed'),
      ],
      paddocks: [
        {'id': 'p1', 'name': 'Pasto da Represa'},
      ],
    );
    await tester.pumpWidget(
      appWith(services, build?.call(services) ?? screen, textScaler: _scale),
    );
    await tester.pumpAndSettle();
    return services;
  }

  for (final style in UiStyle.values) {
    for (final size in _sizes) {
      final where =
          '${style.name} ${size.width.toInt()}x${size.height.toInt()}';

      testWidgets('início, animais e ajustes: $where', (tester) async {
        await open(tester, size, style, const AppShell());
        expect(tester.takeException(), isNull);
        final shell = tester.element(
          find.byType(AnimalsScreen, skipOffstage: false),
        );
        for (final tab in [ShellTab.animals, ShellTab.settings]) {
          ShellTabs.maybeOf(shell)!.select(tab);
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull, reason: tab.name);
        }
        await tester.pumpWidget(const SizedBox());
      });

      testWidgets('achar e ler animal: $where', (tester) async {
        await open(tester, size, style, const ReadScreen());
        _padFits(tester, size, footer: false);
        await _tap(tester, _key('pad-4'));
        await _tap(tester, _key('pad-2'));
        await _tap(tester, _key('pad-0'));
        expect(tester.takeException(), isNull);
        await _tap(tester, _key('pad-3'));
        await _tap(tester, _key('animal-row-animal-4203'));
        expect(_key('read-state'), findsOneWidget);
        expect(tester.takeException(), isNull);
      });

      testWidgets('pesagem: $where', (tester) async {
        final services = await open(
          tester,
          size,
          style,
          const SizedBox(),
          build: (s) => WeighingScreen(animal: s.herd.animals.first),
        );
        _padFits(tester, size);
        for (final key in ['3', '1', '0']) {
          await _tap(tester, _key('pad-$key'));
        }
        await _tap(tester, _key('guided-next'));
        expect(find.text('Está certo?'), findsOneWidget);
        expect(_key('guided-next').hitTestable(), findsOneWidget);
        expect(tester.takeException(), isNull);
        await _tap(tester, _key('guided-next'));
        expect(services.outbox.entries, hasLength(1));
        expect(tester.takeException(), isNull);
      });

      testWidgets('achar animal dentro dos passos: $where', (tester) async {
        await open(tester, size, style, const BirthScreen());
        _padFits(tester, size);
        expect(tester.takeException(), isNull);
      });

      testWidgets('ficha: $where', (tester) async {
        await open(
          tester,
          size,
          style,
          const SizedBox(),
          build: (s) => AnimalScreen(animal: s.herd.animals.first),
        );
        expect(tester.takeException(), isNull);
      });

      testWidgets('embarque, aviso e chegada: $where', (tester) async {
        final services = await open(
          tester,
          size,
          style,
          ShipmentScreen(client: _api),
        );
        expect(tester.takeException(), isNull);

        await _tap(tester, _key('alert-ship-1'));
        await _tap(tester, _key('checkpoint-kind-STOPPED'));
        await _tap(tester, _key('guided-next'));
        await _tap(tester, _key('checkpoint-reason-SLEEP'));
        await _tap(tester, _key('guided-next'));
        await _tap(tester, _key('checkpoint-place-1'));
        await _tap(tester, _key('guided-next'));
        expect(_key('guided-next').hitTestable(), findsOneWidget);
        await _tap(tester, _key('guided-next'));
        expect(services.outbox.entries.single.envelope.payload, {
          'shipmentId': 'ship-1',
          'kind': 'STOPPED',
          'reason': 'SLEEP',
          'place': 'No posto',
        });
        expect(tester.takeException(), isNull);
        await _tap(tester, _key('guided-done-again'));
        expect(find.text('Aviso: Parei'), findsOneWidget);

        await _tap(tester, find.text('Receber gado').first);
        _padFits(tester, size);
        await _tap(tester, _key('pad-2'));
        await _tap(tester, _key('guided-next'));
        await _tap(tester, _key('missing-a22'));
        await _tap(tester, _key('guided-next'));
        expect(find.text('Confere?'), findsOneWidget);
        expect(tester.takeException(), isNull);
      });
    }
  }

  testWidgets('tablet deitado: visor de um lado, teclado do outro', (
    tester,
  ) async {
    await open(
      tester,
      const Size(1280, 800),
      UiStyle.guided,
      const ReadScreen(),
    );
    expect(tester.getTopLeft(_key('pad-1')).dx, greaterThan(1280 / 2));
  });

  testWidgets('girar não apaga o número na busca dentro dos passos', (
    tester,
  ) async {
    await open(
      tester,
      const Size(800, 1280),
      UiStyle.guided,
      const BirthScreen(),
    );
    await _tap(tester, _key('pad-4'));
    await _tap(tester, _key('pad-2'));
    tester.view.physicalSize = const Size(1280, 800);
    await tester.pumpAndSettle();
    expect(find.text('42'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('girar o tablet não apaga o que foi digitado', (tester) async {
    final services = await open(
      tester,
      const Size(800, 1280),
      UiStyle.guided,
      const WeighingScreen(),
    );
    await _tap(tester, _key('pad-4'));
    await _tap(tester, _key('pad-2'));
    tester.view.physicalSize = const Size(1280, 800);
    await tester.pumpAndSettle();
    expect(find.text('42'), findsOneWidget);

    // Num formulário em passos, a escolha do animal também sobrevive.
    await tester.pumpWidget(
      appWith(
        services,
        WeighingScreen(
          key: const ValueKey('steps'),
          animal: services.herd.animals.first,
        ),
        textScaler: _scale,
      ),
    );
    await tester.pumpAndSettle();
    await _tap(tester, _key('pad-5'));
    tester.view.physicalSize = const Size(800, 1280);
    await tester.pumpAndSettle();
    expect(find.text('5'), findsNWidgets(2));
    expect(tester.takeException(), isNull);
  });
}
