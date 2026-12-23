import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_preferences.dart';
import 'package:traceagro_app/core/ui_profile/ui_profile.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/pass/brucellosis_screen.dart';
import 'package:traceagro_app/features/pass/pass_screen.dart';
import 'package:traceagro_app/features/notice/notice_screen.dart';
import 'package:traceagro_app/features/shipment/loading_screen.dart';
import 'package:traceagro_app/features/shortcuts/shortcut_actions.dart';
import 'package:traceagro_app/features/shortcuts/shortcuts_screen.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_api.dart' show phone, tap;
import 'support/test_session.dart';

const _all = {
  'tasks',
  'vaccine-official',
  'brucellosis',
  'notice',
  'several',
  'loading',
  'trough',
  'body-score',
  'breeding',
  'pregnancy',
  'sort',
  'count',
  'round',
  'rain',
  'my-day',
  'call',
  'heat',
  'weaning',
  'supply',
};

const _byRole = <String, Set<String>>{
  // Vacina é por delegação (health.apply), que OPER não tem por padrão.
  'OPER': {
    'tasks',
    'brucellosis',
    'notice',
    'several',
    'loading',
    'trough',
    'body-score',
    'breeding',
    'sort',
    'count',
    'round',
    'rain',
    'my-day',
    'call',
    'heat',
    'weaning',
    'supply',
  },
  'PROD': {
    'tasks',
    'vaccine-official',
    'brucellosis',
    'notice',
    'several',
    'loading',
    'trough',
    'body-score',
    'breeding',
    'sort',
    'count',
    'round',
    'rain',
    'my-day',
    'call',
    'heat',
    'weaning',
    'supply',
  },
  'TECN': _all,
  'VETE': {
    'tasks',
    'brucellosis',
    'notice',
    'trough',
    'body-score',
    'breeding',
    'pregnancy',
    'count',
    'round',
    'rain',
    'my-day',
    'call',
    'heat',
    'weaning',
    'supply',
  },
  'CERT': {},
  'TRAN': {},
  'FRIG': {},
  'AUDI': {},
  // Quem só administra pode chamar o responsável e ver as tarefas.
  'ADMO': {'tasks', 'call'},
  'ADMP': {'tasks', 'call'},
  'PUBL': {},
};

Finder _key(String name) => find.byKey(ValueKey(name));

/// "Mais coisas": bloco do Início nos estilos com barra, linha no guiado.
Finder _entry(UiStyle style) =>
    _key(style.isGuided ? 'guided-more' : 'home-action-shortcuts');

/// Um serviço dentro de "Mais coisas".
Finder _service(UiStyle style, String id) =>
    _key(style.isGuided ? 'more-action-$id' : 'shortcut-$id');

Future<AppServices> _shell(
  WidgetTester tester, {
  List<String> roles = const ['PROD'],
  UiStyle style = UiStyle.guided,
  Size size = const Size(412, 1600),
  TextScaler? textScaler,
}) async {
  phone(tester, size);
  final services = await signedInServices(roles, style: style);
  addTearDown(services.dispose);
  await tester.pumpWidget(
    appWith(services, const AppShell(), textScaler: textScaler),
  );
  await tester.pumpAndSettle();
  return services;
}

/// Ajustes, pela aba no estilo comum e por "Mais coisas" no guiado.
Future<void> _openShortcutSettings(WidgetTester tester, UiStyle style) async {
  if (style.isGuided) {
    await tap(tester, _key('guided-more'));
    await tap(tester, _key('more-action-settings'));
  } else {
    await tap(tester, find.text('Ajustes'));
  }
  await tap(tester, _key('settings-shortcuts'));
}

Future<void> _goHome(WidgetTester tester, UiStyle style) async {
  await tap(tester, _key('guided-appbar-back'));
  await tap(tester, style.isGuided ? _key('guided-home') : find.text('Início'));
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  test('cada papel só vê os atalhos que pode usar', () async {
    for (final MapEntry(key: role, value: allowed) in _byRole.entries) {
      final auth = await signedInSession([role]);
      expect(
        allowedShortcuts(auth).map((a) => a.id).toSet(),
        allowed,
        reason: role,
      );
    }
  });

  test('OPER com delegação de vacina ganha vacina e brinco oficial', () async {
    final auth = await signedInSession(
      ['OPER'],
      permissions: ['field.operate', 'health.apply'],
    );
    expect(allowedShortcuts(auth).map((a) => a.id).toSet(), _byRole['PROD']);
  });

  test('sessão antiga sem permissões não presume vacinar', () async {
    final oper = await signedInSession(['OPER'], permissions: const []);
    expect(allowedShortcuts(oper).map((a) => a.id).toSet(), _byRole['OPER']);
    final prod = await signedInSession(['PROD'], permissions: const []);
    expect(allowedShortcuts(prod).map((a) => a.id).toSet(), _byRole['PROD']);
  });

  test('a escolha é de cada pessoa e sobrevive a reabrir', () async {
    final auth = await signedInSession(['PROD']);
    final ui = UiPreferences(auth);
    await ui.init();
    expect(visibleShortcuts(auth, ui), hasLength(_byRole['PROD']!.length));
    await ui.setShortcut('notice', false);
    await ui.setShortcut('loading', false);
    await ui.setShortcut('loading', true);
    ui.dispose();

    final again = UiPreferences(auth);
    await again.init();
    expect(again.shortcutsOff, {'notice'});
    again.dispose();

    final other = await signedInSession(['PROD'], actorId: 'actor-2');
    final theirs = UiPreferences(other);
    await theirs.init();
    expect(theirs.shortcutsOff, isEmpty);
    theirs.dispose();
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getStringList('traceagro.ui.shortcuts.actor-1'), ['notice']);
  });

  testWidgets('cada atalho abre a tela combinada', (tester) async {
    await tester.pumpWidget(const SizedBox());
    final context = tester.element(find.byType(SizedBox));
    Widget open(String id) => shortcutCatalog
        .singleWhere((a) => a.id == id)
        .screen!(context, UiProfile.operator);

    final vaccine = open('vaccine-official') as PassScreen;
    expect(vaccine.services, {PassService.vaccinate, PassService.official});
    expect((open('several') as PassScreen).services, isNull);
    expect(open('brucellosis'), isA<BrucellosisScreen>());
    expect(open('notice'), isA<NoticeScreen>());
    expect(open('loading'), isA<LoadingScreen>());
  });

  for (final style in UiStyle.values) {
    testWidgets(
      '"Mais coisas" junta tudo o que não está no Início (${style.name})',
      (tester) async {
        await _shell(tester, roles: ['VETE'], style: style);
        expect(find.text('Atalhos'), findsNothing);
        expect(find.text('Mais coisas'), findsOneWidget);
        await tap(tester, _entry(style));
        expect(_service(style, 'notice'), findsOneWidget);
        expect(_service(style, 'brucellosis'), findsOneWidget);
        expect(_service(style, 'loading'), findsNothing);
        if (style.isGuided) {
          expect(_key('more-action-pending'), findsOneWidget);
          expect(_key('more-action-settings'), findsOneWidget);
        }
        // Cada serviço num lugar só: o cocho já tem bloco próprio.
        final onHome = _key('home-action-trough').evaluate().isNotEmpty;
        if (onHome) expect(_service(style, 'trough'), findsNothing);
      },
    );

    testWidgets('desligados todos a entrada some; Ajustes religa '
        '(${style.name})', (tester) async {
      final services = await _shell(tester, roles: ['VETE'], style: style);
      await _openShortcutSettings(tester, style);
      expect(_key('shortcut-toggle-loading'), findsNothing);
      await tap(tester, _key('shortcut-toggle-tasks'));
      await tap(tester, _key('shortcut-toggle-notice'));
      await tap(tester, _key('shortcut-toggle-brucellosis'));
      await tap(tester, _key('shortcut-toggle-trough'));
      for (final id in [
        'body-score',
        'breeding',
        'pregnancy',
        'count',
        'round',
        'rain',
        'my-day',
        'call',
        'heat',
        'weaning',
        'supply',
      ]) {
        await tap(tester, _key('shortcut-toggle-$id'));
      }
      expect(services.ui.shortcutsOff, _byRole['VETE']);
      await _goHome(tester, style);
      // No guiado a linha continua: é por ela que se chega a Ajustes.
      if (!style.isGuided) expect(_entry(style), findsNothing);

      await _openShortcutSettings(tester, style);
      await tap(tester, _key('shortcut-toggle-notice'));
      await _goHome(tester, style);
      await tap(tester, _entry(style));
      expect(_service(style, 'notice'), findsOneWidget);
      expect(_service(style, 'brucellosis'), findsNothing);
    });

    testWidgets('cabe em 360×640 com letra grande (${style.name})', (
      tester,
    ) async {
      await _shell(
        tester,
        style: style,
        size: const Size(360, 640),
        textScaler: const TextScaler.linear(1.8),
      );
      expect(tester.takeException(), isNull);
      // A lista do Início comum só monta o que está perto de aparecer.
      await tester.scrollUntilVisible(
        _entry(style),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tap(tester, _entry(style));
      expect(tester.takeException(), isNull);
      await tester.scrollUntilVisible(
        _service(style, 'loading'),
        200,
        scrollable: find.byType(Scrollable).last,
      );
      expect(tester.takeException(), isNull);

      final services = await signedInServices(['PROD'], style: style);
      addTearDown(services.dispose);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        appWith(
          services,
          const ShortcutSettingsScreen(),
          textScaler: const TextScaler.linear(1.8),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.scrollUntilVisible(
        _key('shortcut-toggle-loading'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(tester.takeException(), isNull);
      expect(
        find.byWidgetPredicate(
          (w) =>
              w is Scrollable &&
              axisDirectionToAxis(w.axisDirection) == Axis.horizontal,
        ),
        findsNothing,
      );
    });
  }

  testWidgets('quem não tem atalho não vê a entrada nem o ajuste', (
    tester,
  ) async {
    await _shell(tester, roles: ['CERT'], style: UiStyle.standard);
    expect(_entry(UiStyle.standard), findsNothing);
    await tap(tester, find.text('Ajustes'));
    expect(_key('settings-shortcuts'), findsNothing);
  });

  testWidgets('motorista não vê atalhos', (tester) async {
    await _shell(tester, roles: ['TRAN']);
    expect(_key('home-action-shortcuts'), findsNothing);
    expect(find.text('Meus serviços'), findsNothing);
  });
}
