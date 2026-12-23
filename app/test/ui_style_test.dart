import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/theme/tokens.dart';
import 'package:traceagro_app/core/ui_profile/ui_preferences.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/widgets/guided.dart';
import 'package:traceagro_app/core/widgets/ui_style_selector.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/home/guided_home_screen.dart';
import 'package:traceagro_app/features/home/home_screen.dart';
import 'package:traceagro_app/core/ui_profile/ui_profile.dart';
import 'package:traceagro_app/features/vaccination/vaccination_screen.dart';
import 'package:traceagro_app/main.dart';

import 'support/test_session.dart';

/// Estilos visuais (Doc 20 §10): Padrão, Cartões grandes e Passo a passo.
/// O estilo só muda a apresentação; estes testes cobrem a escolha por
/// usuário, a troca ao vivo no app inteiro e que o Passo a passo continua
/// obedecendo às permissões e gerando os mesmos eventos.
void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  group('estilo por usuário', () {
    test('sem escolha, o Passo a passo', () async {
      final services = await signedInServices(['OPER'], style: null);
      expect(services.ui.stylePreference, isNull);
      expect(services.ui.style, UiStyle.guided);
      services.dispose();
    });

    test(
      'a escolha fica gravada por actorId e sobrevive à reabertura',
      () async {
        final first = await signedInServices(['OPER']);
        await first.ui.setStyle(UiStyle.guided);
        first.dispose();

        final stored = await SharedPreferences.getInstance();
        expect(
          stored.getString(UiPreferences.styleStorageKey('actor-1')),
          'guided',
        );

        final reopened = await signedInServices(['OPER'], style: null);
        expect(reopened.ui.style, UiStyle.guided);
        reopened.dispose();
      },
    );

    test('a escolha de um não passa para outro no mesmo aparelho', () async {
      SharedPreferences.setMockInitialValues({
        UiPreferences.styleStorageKey('actor-1'): 'cards',
      });
      final oper = await signedInSession(['OPER']);
      final prefs = UiPreferences(oper);
      await prefs.init();
      expect(prefs.style, UiStyle.cards);

      final other = await signedInSession(['VETE'], actorId: 'actor-2');
      final otherPrefs = UiPreferences(other);
      await otherPrefs.init();
      expect(otherPrefs.style, UiStyle.guided);
      prefs.dispose();
      otherPrefs.dispose();
    });

    test('ao sair, a tela de entrada fica no estilo de quem saiu', () async {
      final services = await signedInServices(['OPER']);
      await services.ui.setStyle(UiStyle.cards);
      await services.auth.logout();

      expect(services.ui.actorId, isNull);
      expect(
        services.ui.style,
        UiStyle.cards,
        reason: 'quem usa letra grande não reencontra a letra pequena',
      );
      services.dispose();
    });

    test('cada estilo tem sua paleta e alvos ≥ 56px', () {
      for (final style in UiStyle.values) {
        expect(style.metrics.tap, greaterThanOrEqualTo(56), reason: style.name);
      }
      expect(UiStyle.cards.metrics.tap, greaterThanOrEqualTo(72));
      expect(UiStyle.guided.palette.brightness, Brightness.dark);
      expect(UiStyle.fromStorage('cards'), UiStyle.cards);
      expect(UiStyle.fromStorage('xyz'), isNull);
    });
  });

  group('troca ao vivo', () {
    testWidgets('trocar em Ajustes repinta o app inteiro sem perder estado', (
      tester,
    ) async {
      final services = await signedInServices(['OPER']);
      await tester.pumpWidget(
        appWith(
          services,
          const Scaffold(
            body: Column(
              children: [
                _Counter(),
                Expanded(
                  child: SingleChildScrollView(child: UiStyleSelector()),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.text('+1'));
      await tester.pump();
      expect(find.text('1'), findsOneWidget);
      expect(_swatch(tester), TaPalette.standard.paper);

      await tester.tap(find.byKey(const ValueKey('ui-style-cards')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('switch-confirm')));
      await tester.pumpAndSettle();

      expect(services.ui.style, UiStyle.cards);
      expect(
        _swatch(tester),
        TaPalette.cards.paper,
        reason: 'widget que lê TaColors sem depender do tema também troca',
      );
      expect(find.text('1'), findsOneWidget, reason: 'estado mantido');
      services.dispose();
    });
  });

  group('layout', () {
    for (final size in const [Size(360, 640), Size(412, 915)]) {
      testWidgets('Início cabe em ${size.width.toInt()}×${size.height.toInt()} '
          'em todo estilo, perfil e texto ampliado', (tester) async {
        tester.view.physicalSize = size;
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        final services = await signedInServices(['TECN']);
        addTearDown(services.dispose);

        for (final style in UiStyle.values) {
          await services.ui.setStyle(style);
          for (final profile in UiProfile.values) {
            for (final scale in const [1.0, 1.6]) {
              await services.ui.setPreference(profile);
              await tester.pumpWidget(
                appWith(
                  services,
                  Scaffold(
                    body: style.isGuided
                        ? const GuidedHomeScreen()
                        : const HomeScreen(),
                  ),
                  textScaler: TextScaler.linear(scale),
                ),
              );
              await tester.pump();
              expect(
                tester.takeException(),
                isNull,
                reason: '${style.name} ${profile.name} ×$scale',
              );
            }
          }
        }
      });
    }
  });

  group('Passo a passo', () {
    testWidgets('shell sem barra inferior; Início com até três botões', (
      tester,
    ) async {
      _phone(tester);
      final services = await signedInServices(['TECN']);
      await services.ui.setStyle(UiStyle.guided);
      await tester.pumpWidget(appWith(services, const AppShell()));
      await tester.pump();

      expect(find.byType(BottomAppBar), findsNothing);
      expect(find.byType(FloatingActionButton), findsNothing);
      expect(find.byType(GuidedBigButton), findsNWidgets(guidedHomeLimit));
      expect(find.byKey(const ValueKey('guided-more')), findsOneWidget);
      services.dispose();
    });

    testWidgets('"Mais coisas" leva às abas e o botão Início volta', (
      tester,
    ) async {
      _phone(tester);
      final services = await signedInServices(['TECN']);
      await services.ui.setStyle(UiStyle.guided);
      await tester.pumpWidget(appWith(services, const AppShell()));
      await tester.pump();

      await tester.tap(find.byKey(const ValueKey('guided-more')));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('more-action-settings')),
        200,
        scrollable: find.byType(Scrollable).last,
      );

      await tester.tap(find.byKey(const ValueKey('more-action-settings')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('guided-home')), findsOneWidget);
      await tester.ensureVisible(find.byKey(const ValueKey('settings-more')));
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('settings-more')));
      await tester.pumpAndSettle();
      expect(find.text('Estilo da tela'.toUpperCase()), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('guided-appbar-back')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('guided-home')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('guided-home')), findsNothing);
      expect(find.byKey(const ValueKey('guided-more')), findsOneWidget);
      services.dispose();
    });

    testWidgets('estilo nunca concede ação: VETE não vê Pesar', (tester) async {
      final services = await signedInServices(['VETE']);
      await services.ui.setStyle(UiStyle.guided);
      await tester.pumpWidget(appWith(services, const AppShell()));
      await tester.pump();

      expect(find.byKey(const ValueKey('home-action-weighing')), findsNothing);
      expect(
        find.byKey(const ValueKey('home-action-vaccination')),
        findsOneWidget,
      );
      services.dispose();
    });

    testWidgets(
      'vacinação em passos gera o mesmo evento e confirma em tela fixa',
      (tester) async {
        _phone(tester);
        SharedPreferences.setMockInitialValues({
          'traceagro.herd-cache.v2.property-1': jsonEncode({
            'animals': [
              {
                'animalId': 'a1',
                'visualTagNumber': '4201',
                'rfidCode': '982000',
                'sex': 'F',
                'breed': 'NELORE',
                'ageMonths': 20,
                'lot': 'Lote A',
                'status': 'active',
                'lastWeightKg': 450.0,
                'gmdKgDay': 0.8,
              },
            ],
            'vetProducts': [
              {
                'code': 'IVM',
                'name': 'Ivermectina',
                'withdrawalSlaughterDays': 28,
              },
            ],
          }),
        });
        final services = await signedInServices(['TECN']);
        await services.herd.restoreCache();
        await services.ui.setStyle(UiStyle.guided);
        await tester.pumpWidget(appWith(services, const VaccinationScreen()));
        await tester.pump();

        final next = find.byKey(const ValueKey('guided-next'));
        ButtonStyleButton nextButton() =>
            tester.widget<ButtonStyleButton>(next);

        Future<void> tapKey(String key) async {
          await tester.tap(find.byKey(ValueKey(key)));
          await tester.pump();
        }

        expect(find.text('O que vai dar?'), findsOneWidget);
        expect(
          nextButton().onPressed,
          isNull,
          reason: 'sem produto, não avança',
        );
        await tapKey('vac-product-IVM');
        await tester.tap(next);
        await tester.pump();

        expect(find.text('Quais animais?'), findsOneWidget);
        await tapKey('vac-mode-one');

        for (final digit in '4201'.split('')) {
          await tester.ensureVisible(find.byKey(ValueKey('pad-$digit')));
          await tester.pump();
          await tapKey('pad-$digit');
        }
        await tester.ensureVisible(find.byKey(const ValueKey('animal-row-a1')));
        await tester.pump();
        await tapKey('animal-row-a1');
        await tester.tap(next);
        await tester.pump();

        expect(find.text('Quanto deu?'), findsOneWidget);
        expect(nextButton().onPressed, isNull, reason: 'dose começa vazia');
        await tapKey('pad-5');
        await tester.tap(next);
        await tester.pump();

        expect(find.text('Por onde?'), findsOneWidget);
        expect(nextButton().onPressed, isNull, reason: 'via sem padrão');
        await tapKey('vac-route-SC');
        await tester.tap(next);
        await tester.pump();

        expect(find.text('Está certo?'), findsOneWidget);
        expect(find.textContaining('Ivermectina'), findsWidgets);
        await tester.tap(next);
        await tester.pumpAndSettle();

        final entries = services.outbox.entries
            .where((e) => e.kind == EventKind.vaccination)
            .toList();
        expect(entries, hasLength(1));
        expect(entries.single.envelope.animalId, 'a1');
        expect(entries.single.envelope.payload['productRef'], 'IVM');
        expect(entries.single.envelope.payload['dosage'], '5 ml');
        expect(entries.single.envelope.payload['route'], 'SC');
        expect(find.byType(GuidedDoneScreen), findsOneWidget);
        expect(find.text('Guardado no aparelho'), findsOneWidget);
        services.dispose();
      },
    );
  });

  // Regressão (S20 FE): no estilo claro, hora e bateria brancas sumiam no papel.
  testWidgets('hora e bateria aparecem em toda aba do estilo Padrão', (
    tester,
  ) async {
    _phone(tester);
    final services = await signedInServices(['OPER'], style: UiStyle.standard);
    addTearDown(services.dispose);
    await tester.pumpWidget(appWith(services, const AppShell()));
    await tester.pumpAndSettle();
    // Sem cor própria o Android pinta uma tarja cinza atrás da hora.
    expect(SystemChrome.latestStyle!.statusBarColor, Colors.transparent);
    expect(SystemChrome.latestStyle!.statusBarIconBrightness, Brightness.light);
    await tester.tap(find.text('Ajustes'));
    await tester.pumpAndSettle();
    expect(SystemChrome.latestStyle!.statusBarColor, Colors.transparent);
    expect(SystemChrome.latestStyle!.statusBarIconBrightness, Brightness.dark);
  });
}

/// Celular comum (412×915): o Início guiado cabe sem rolar.
void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(412, 915);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

Color? _swatch(WidgetTester tester) =>
    (tester.widget<Container>(find.byKey(const ValueKey('swatch'))).decoration
            as BoxDecoration?)
        ?.color;

/// Estado local + uma cor lida direto de TaColors, como fazem as telas.
class _Counter extends StatefulWidget {
  const _Counter();

  @override
  State<_Counter> createState() => _CounterState();
}

class _CounterState extends State<_Counter> {
  int n = 0;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Container(
        key: const ValueKey('swatch'),
        width: 10,
        height: 10,
        decoration: BoxDecoration(color: TaColors.paper),
      ),
      Text('$n'),
      TextButton(onPressed: () => setState(() => n++), child: const Text('+1')),
    ],
  );
}
