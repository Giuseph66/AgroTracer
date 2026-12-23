import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/tracking/position_source.dart';
import 'package:traceagro_app/core/ui_profile/shell_tabs.dart';
import 'package:traceagro_app/core/ui_profile/ui_action.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';
import 'package:traceagro_app/domain/models.dart';
import 'package:traceagro_app/features/animal/animal_screen.dart';
import 'package:traceagro_app/features/animals/animals_screen.dart';
import 'package:traceagro_app/features/areas/move_screen.dart';
import 'package:traceagro_app/features/auth/login_screen.dart';
import 'package:traceagro_app/features/auth/new_password_screen.dart';
import 'package:traceagro_app/features/birth/birth_screen.dart';
import 'package:traceagro_app/features/death/death_screen.dart';
import 'package:traceagro_app/features/notice/notice_screen.dart';
import 'package:traceagro_app/features/onboarding/onboarding_screen.dart';
import 'package:traceagro_app/features/pass/pass_screen.dart';
import 'package:traceagro_app/features/profile/profile_edit_screen.dart';
import 'package:traceagro_app/features/profile/profile_screen.dart';
import 'package:traceagro_app/features/shipment/loading_screen.dart';
import 'package:traceagro_app/features/shipment/shipment_screen.dart';
import 'package:traceagro_app/features/shortcuts/shortcuts_screen.dart';
import 'package:traceagro_app/features/trough/trough_screen.dart';
import 'package:traceagro_app/features/vaccination/vaccination_screen.dart';
import 'package:traceagro_app/features/weighing/weighing_screen.dart';
import 'package:traceagro_app/main.dart';

import 'support/fake_positions.dart';
import 'support/fake_api.dart';
import 'support/test_session.dart';

/// As telas principais do celular pequeno ao tablet, em pé e deitado: nada
/// estoura e toda ação principal está na tela ou se alcança rolando.
const _sizes = [
  Size(320, 568),
  Size(360, 640),
  Size(412, 915),
  Size(640, 360),
  Size(800, 1280),
];

Finder _key(String key) => find.byKey(ValueKey(key));

/// Passos fixos em vez de `pumpAndSettle`: há telas com indicador girando.
Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
}

/// A ação existe, cabe inteira e responde ao toque — rolando, se preciso.
Future<void> _reach(WidgetTester tester, Finder finder) async {
  // Lista montada sob demanda: rola até o item existir.
  for (var i = 0; i < 30 && finder.evaluate().isEmpty; i++) {
    await tester.drag(
      find.byType(Scrollable).hitTestable().first,
      const Offset(0, -150),
      warnIfMissed: false,
    );
    await tester.pump();
  }
  expect(finder, findsWidgets);
  final one = finder.first;
  await tester.ensureVisible(one);
  await _settle(tester);
  expect(one.hitTestable(), findsOneWidget, reason: 'não dá para tocar: $one');
  final screen = Offset.zero & tester.view.physicalSize;
  final rect = tester.getRect(one);
  expect(
    screen.inflate(.5).contains(rect.topLeft) &&
        screen.inflate(.5).contains(rect.bottomRight),
    isTrue,
    reason: '$one em $rect não cabe em ${screen.size}',
  );
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await _reach(tester, finder);
  await tester.tap(finder.first);
  await _settle(tester);
}

Future<void> _reachAll(WidgetTester tester, List<String> keys) async {
  for (final key in keys) {
    await _reach(tester, _key(key));
  }
}

const _pad = ['pad-1', 'pad-3', 'pad-7', 'pad-0', 'pad-erase'];

final _products = [
  {'code': 'AFT', 'name': 'Febre aftosa', 'kind': 'VACCINE'},
  {
    'code': 'IVM',
    'name': 'Ivermectina de longa ação',
    'kind': 'DEWORMER',
    'withdrawalSlaughterDays': 35,
  },
];

/// Embarques como a API devolve: um saindo daqui, um chegando.
final _shipments = MockClient((request) async {
  final list = request.url.path.endsWith('/shipments');
  return http.Response(
    jsonEncode(
      list
          ? {
              'data': [
                {
                  'shipmentId': 'sai',
                  'status': 'DISPATCHED',
                  'purpose': 'VENDA',
                  'animalCount': 2,
                  'originPropertyId': 'property-1',
                  'originName': 'Fazenda Teste',
                  'destinationName': 'Frigorífico Central do Vale do Rio',
                },
                {
                  'shipmentId': 'chega',
                  'status': 'DISPATCHED',
                  'animalCount': 2,
                  'originName': 'Fazenda Boa Vista do Rio Grande',
                  'destinationName': 'Fazenda Teste',
                  'destinationPropertyId': 'property-1',
                  'dispatchedAt': '2026-12-22T08:00:00Z',
                },
              ],
            }
          : {
              'animals': [
                for (final n in ['4200', '4201'])
                  {'animalId': 'animal-$n', 'visualTagNumber': n},
              ],
            },
    ),
    200,
  );
});

/// Serviços com a sessão aberta e um rebanho pequeno no aparelho.
Future<AppServices> _farm(List<String> roles, UiStyle style) async {
  final services = await signedInServices(roles, style: style);
  addTearDown(services.dispose);
  await seedHerd(
    services,
    animals: [
      for (var i = 0; i < 4; i++)
        testAnimal(
          '420$i',
          weight: 300,
          paddockId: 'p1',
          rfid: '98200012345678$i',
        ),
      testAnimal('99999999', sex: 'M', paddockId: 'p2'),
    ],
    paddocks: [
      {'id': 'p1', 'name': 'Pasto da Represa do Fundo'},
      {'id': 'p2', 'name': 'Alto'},
    ],
    vetProducts: _products,
  );
  return services;
}

typedef _Screen =
    Future<void> Function(WidgetTester tester, UiStyle style, double scale);

Future<void> _pump(
  WidgetTester tester,
  AppServices services,
  Widget home,
  double scale,
) async {
  await tester.pumpWidget(
    appWith(services, home, textScaler: TextScaler.linear(scale)),
  );
  await _settle(tester);
}

/// Abre [build] com o rebanho e confere o que [check] pedir.
_Screen _screen(
  Widget Function(AppServices services) build,
  Future<void> Function(WidgetTester tester, AppServices services) check, {
  List<String> roles = const ['OPER'],
}) => (tester, style, scale) async {
  final services = await _farm(roles, style);
  await _pump(tester, services, build(services), scale);
  await check(tester, services);
};

Future<AppServices> _login(WidgetTester tester, double scale) async {
  final services = AppServices(
    session: AuthSession(
      baseUrl: 'https://base.traceagro.test',
      client: MockClient((_) async => http.Response('{}', 401)),
    ),
    voice: Voice(engine: RecordingVoice(), autoByDefault: true),
  );
  addTearDown(services.dispose);
  await services.ui.init();
  await _pump(tester, services, const LoginScreen(), scale);
  return services;
}

final Map<String, _Screen> _screens = {
  'entrada por código': (tester, style, scale) async {
    await _login(tester, scale);
    await _reachAll(tester, _pad);
    await _reach(tester, find.text('Entrar'));
    await _reach(tester, find.text('Não tenho código'));
    // Recusado: o recado ocupa o brinco e o teclado continua lá.
    for (final digit in '11112222'.split('')) {
      await _tap(tester, _key('pad-$digit'));
    }
    await _reachAll(tester, _pad);
  },
  'entrada do motorista': (tester, style, scale) async {
    await _login(tester, scale);
    await _tap(tester, _key('login-driver'));
    await _reachAll(tester, _pad);
    await _reach(tester, find.text('Entrar'));
    for (final digit in '11112222'.split('')) {
      await _tap(tester, _key('pad-$digit'));
    }
    await _reachAll(tester, _pad);
    await _reach(tester, _key('login-back'));
  },
  'entrada por e-mail': (tester, style, scale) async {
    await _login(tester, scale);
    await _tap(tester, find.text('Entrar com e-mail'));
    await _reachAll(tester, ['login-email', 'login-password', 'login-back']);
    await _reach(tester, find.byTooltip('Mostrar senha'));
    await tester.enterText(_key('login-email'), 'a@b.test');
    await tester.enterText(_key('login-password'), 'errada');
    await _tap(tester, find.text('Entrar'));
    await _reach(tester, find.text('Entrar'));
  },
  'senha nova': _screen((_) => const NewPasswordScreen(), (tester, _) async {
    await _reachAll(tester, ['password-next', 'password-show']);
  }),
  'primeiro uso': _screen((_) => OnboardingScreen(onDone: () {}), (
    tester,
    _,
  ) async {
    await _tap(tester, _key('onboarding-voice-yes'));
    var answered = false;
    for (var page = 0; page < 8; page++) {
      if (_key('pad-2').evaluate().isNotEmpty && !answered) {
        await _reachAll(tester, _pad);
        await _tap(tester, _key('pad-2'));
        await _tap(tester, _key('pad-5'));
        answered = true;
      }
      if (_key('onboarding-next').evaluate().isEmpty) break;
      await _tap(tester, _key('onboarding-next'));
    }
    expect(answered, isTrue);
  }),
  for (final role in ['OPER', 'PROD'])
    'início $role': _screen((_) => const AppShell(), (tester, _) async {
      final actions = find.byWidgetPredicate(
        (w) => switch (w.key) {
          ValueKey<String>(:final value) => value.startsWith('home-action-'),
          _ => false,
        },
      );
      final keys = [
        for (final element in actions.evaluate()) element.widget.key!,
      ];
      expect(keys, isNotEmpty);
      for (final key in keys) {
        await _reach(tester, find.byKey(key));
      }
    }, roles: [role]),
  'início do motorista': (tester, style, scale) async {
    final api = FakeApi(['TRAN'])
      ..shipments = [
        {
          'shipmentId': 'ship-1',
          'status': 'DISPATCHED',
          'animalCount': 120,
          'originName': 'Fazenda Boa Vista do Rio Grande',
          'destinationName': 'Frigorífico Central do Vale',
          'vehiclePlate': 'ABC1D23',
          'gtaNumber': 'GO-2026-000998877',
        },
      ]
      ..objects['/driver/me'] = {
        'driver': {
          'name': 'João Batista de Albuquerque',
          'phone': '64999998888',
          'licenseCategory': 'E',
          'licenseValidUntil': '2020-01-01',
          'carrierName': 'Transportes Boi na Estrada do Centro-Oeste',
        },
        'organizationName': 'Agropecuária Boa Vista do Rio Grande',
        'tracking': {'enabled': true, 'intervalSeconds': 30},
        'trips': [
          {
            'shipmentId': 'ship-0',
            'status': 'RECEIVED_WITH_DISCREPANCY',
            'animalCount': 120,
            'receivedCount': 118,
            'originName': 'Fazenda Boa Vista do Rio Grande',
            'destinationName': 'Frigorífico Central do Vale',
            'dispatchedAt': '2026-07-01T12:00:00Z',
            'receivedAt': '2026-07-02T12:00:00Z',
          },
        ],
        'stats': {'trips': 1, 'open': 1},
      };
    final gps = FakePositions()..block = TrackingBlock.deniedForever;
    final services = await appServices(api, style: style, positions: gps);
    addTearDown(services.dispose);
    await _pump(tester, services, const AppShell(), scale);
    await _tap(tester, _key('tracking-turn-on'));
    await _reach(tester, _key('tracking-no'));
    await _tap(tester, _key('tracking-yes'));
    await _reachAll(tester, ['tracking-settings', 'tracking-turn-off']);
    gps.block = null;
    await services.tracker.turnOn('ship-1');
    await _settle(tester);
    await _reach(tester, _key('tracking-turn-off'));
    await services.tracker.turnOff();
    await _reach(tester, _key('alert-ship-1'));
    for (final (page, end) in [
      ('driver-trips', find.textContaining('Saiu 01/07')),
      ('driver-data', find.text('Trabalha com')),
    ]) {
      await _tap(tester, _key(page));
      await _reach(tester, end);
      await _tap(tester, _key('guided-appbar-back'));
    }
    if (style.isGuided) await _reach(tester, _key('driver-settings'));
    services.sync.stop();
  },
  'animais': _screen((_) => const AppShell(), (tester, services) async {
    ShellTabs.maybeOf(
      tester.element(find.byType(AnimalsScreen, skipOffstage: false)),
    )!.select(ShellTab.animals);
    await _settle(tester);
    await _reach(
      tester,
      services.ui.style.isGuided
          ? _key('herd-filter-all')
          : find.textContaining('4200'),
    );
  }),
  for (final (role, actions) in const [
    ('OPER', ['weigh', 'move']),
    ('PROD', ['vaccinate', 'move', 'death']),
  ])
    'ficha $role': _screen((s) => AnimalScreen(animal: s.herd.animals.first), (
      tester,
      _,
    ) async {
      await _reachAll(tester, [for (final a in actions) 'animal-action-$a']);
    }, roles: [role]),
  'pesagem': _screen((s) => WeighingScreen(animal: s.herd.animals.first), (
    tester,
    services,
  ) async {
    await _reachAll(tester, [..._pad, 'guided-next']);
    for (final digit in '310'.split('')) {
      await _tap(tester, _key('pad-$digit'));
    }
    await _tap(tester, _key('guided-next'));
    await _tap(tester, _key('guided-next'));
    expect(services.outbox.entries, hasLength(1));
    await _reach(tester, _key('guided-done-again'));
  }),
  'vacina': _screen((s) => VaccinationScreen(animal: s.herd.animals.first), (
    tester,
    _,
  ) async {
    await _tap(tester, _key('vac-product-IVM'));
    await _reach(tester, _key('guided-next'));
    await _tap(tester, _key('guided-next'));
    await _reach(tester, _key('guided-next'));
  }, roles: ['TECN']),
  'nascimento': _screen((_) => const BirthScreen(), (tester, _) async {
    await _reachAll(tester, [..._pad, 'birth-unknown-mother']);
    await _tap(tester, _key('birth-unknown-mother'));
    await _tap(tester, _key('guided-next'));
    await _reachAll(tester, ['birth-sex-F', 'birth-sex-M', 'guided-next']);
    await _tap(tester, _key('birth-sex-F'));
    await _tap(tester, _key('guided-next'));
    await _reach(tester, _key('guided-next'));
  }),
  'morte': _screen((s) => DeathScreen(animal: s.herd.animals.first), (
    tester,
    _,
  ) async {
    await _reach(tester, _key('guided-next'));
    await _tap(tester, _key('death-cause-disease'));
    await _tap(tester, _key('guided-next'));
    await _reach(tester, _key('guided-next'));
  }, roles: ['PROD']),
  'mudar de pasto': _screen((s) => MoveScreen(animal: s.herd.animals.first), (
    tester,
    _,
  ) async {
    await _tap(tester, _key('move-to-p2'));
    await _reach(tester, _key('guided-next'));
  }),
  'leitura de cocho': _screen((_) => const TroughScreen(), (
    tester,
    services,
  ) async {
    await _reach(tester, _key('guided-next'));
    await _tap(tester, _key('trough-paddock-p1'));
    await _tap(tester, _key('guided-next'));
    await _reachAll(tester, ['trough-score-0', 'trough-score-3']);
    await _tap(tester, _key('trough-score-0.5'));
    await _tap(tester, _key('guided-next'));
    await _reachAll(tester, [..._pad, 'guided-next']);
    await _tap(tester, _key('guided-next'));
    await _tap(tester, _key('guided-next'));
    expect(services.outbox.entries, hasLength(1));
    await _reach(tester, _key('guided-done-again'));
  }),
  'aviso': _screen((_) => const NoticeScreen(), (tester, _) async {
    await _reach(tester, _key('guided-next'));
    await _tap(tester, _key('notice-kind-BROKEN_FENCE'));
    await _tap(tester, _key('guided-next'));
    await _reach(tester, _key('notice-paddock-p2'));
    await _tap(tester, _key('notice-paddock-p2'));
    await _tap(tester, _key('guided-next'));
    await _reach(tester, _key('notice-photo'));
    await _reach(tester, _key('guided-next'));
  }),
  'receber gado': _screen((_) => ShipmentScreen(client: _shipments), (
    tester,
    _,
  ) async {
    await _reach(tester, _key('alert-sai'));
    await _tap(tester, find.text('Receber gado'));
    await _reachAll(tester, [..._pad, 'guided-next']);
    await _tap(tester, _key('pad-2'));
    await _tap(tester, _key('guided-next'));
    await _reach(tester, _key('guided-next'));
  }),
  'aviso da viagem': _screen((_) => ShipmentScreen(client: _shipments), (
    tester,
    _,
  ) async {
    await _tap(tester, _key('alert-sai'));
    await _tap(tester, _key('checkpoint-kind-STOPPED'));
    await _tap(tester, _key('guided-next'));
    await _tap(tester, _key('checkpoint-reason-SLEEP'));
    await _tap(tester, _key('guided-next'));
    await _reach(tester, _key('checkpoint-place-1'));
  }),
  'embarcar': _screen((_) => LoadingScreen(client: _shipments), (
    tester,
    _,
  ) async {
    if (_key('loading-trip-sai').evaluate().isNotEmpty) {
      await _tap(tester, _key('loading-trip-sai'));
    }
    await _reachAll(tester, [..._pad, 'loading-missing', 'loading-finish']);
    for (final digit in '4200'.split('')) {
      await _tap(tester, _key('pad-$digit'));
    }
    await _tap(tester, _key('loading-check'));
    if (_key('loading-next').evaluate().isNotEmpty) {
      await _tap(tester, _key('loading-next'));
    }
    await _tap(tester, _key('loading-finish'));
    await _reachAll(tester, ['loading-send', 'loading-back']);
  }),
  'pendências': _screen((_) => const Scaffold(body: SizedBox()), (
    tester,
    services,
  ) async {
    final bad = services.outbox.enqueue(
      kind: EventKind.weighing,
      subjectId: 'animal-4200',
      animalId: 'animal-4200',
      subjectLabel: 'Brinco 4200',
      payload: {'weightKg': 301.5},
    );
    services.outbox.applyVerdict(
      bad.eventId,
      state: SyncState.conflict,
      code: 'IDENTIFIER_TAKEN',
      detail: 'RFID já ativo em outro animal',
    );
    await _pump(
      tester,
      services,
      const AppShell(),
      tester.platformDispatcher.textScaleFactor,
    );
    ShellTabs.maybeOf(
      tester.element(find.byType(AnimalsScreen, skipOffstage: false)),
    )!.select(ShellTab.pending);
    await _settle(tester);
    await _reach(tester, find.textContaining('4200'));
  }),
  'ajustes': _screen((_) => const AppShell(), (tester, _) async {
    ShellTabs.maybeOf(
      tester.element(find.byType(AnimalsScreen, skipOffstage: false)),
    )!.select(ShellTab.settings);
    await _settle(tester);
    await _reach(tester, _key('settings-profile'));
    await _reach(tester, _key('settings-letter'));
    await _reach(tester, _key('settings-learn'));
  }),
  'perfil': _screen((_) => const ProfileScreen(), (tester, _) async {
    await _reachAll(tester, [
      'profile-name',
      'profile-phone',
      'profile-logout',
    ]);
    await _tap(tester, _key('profile-logout'));
    await _reachAll(tester, ['logout-confirm', 'logout-stay']);
  }),
  'mudar nome': _screen((_) => const EditNameScreen(), (tester, _) async {
    await _reachAll(tester, [
      'profile-name-field',
      'profile-save',
      'profile-back',
    ]);
  }),
  'mudar telefone': _screen((_) => const EditPhoneScreen(), (tester, _) async {
    await _reachAll(tester, [..._pad, 'profile-save', 'profile-back']);
    await _tap(tester, _key('profile-save'));
    await _reachAll(tester, [..._pad, 'profile-save']);
  }),
  'atalhos': _screen((_) => const ShortcutsScreen(), (tester, services) async {
    for (final id in ['notice', 'loading', 'brucellosis']) {
      await services.ui.setShortcut(id, true);
    }
    await _settle(tester);
    final actions = find.byWidgetPredicate(
      (w) => switch (w.key) {
        ValueKey<String>(:final value) => value.startsWith('shortcut-'),
        _ => false,
      },
    );
    expect(actions, findsWidgets);
    for (final element in actions.evaluate().toList()) {
      await _reach(tester, find.byKey(element.widget.key!));
    }
  }),
  'escolher atalhos': _screen((_) => const ShortcutSettingsScreen(), (
    tester,
    _,
  ) async {
    await _reach(tester, _key('shortcut-toggle-notice'));
  }),
  'passada': _screen((_) => const PassScreen(), (tester, _) async {
    await _reach(tester, _key('guided-next'));
    await _tap(tester, _key('pass-service-weigh'));
    await _tap(tester, _key('pass-service-move'));
    await _tap(tester, _key('guided-next'));
    await _tap(tester, _key('pass-paddock-p2'));
    await _tap(tester, _key('guided-next'));
    // Conferir o que vai fazer e começar.
    await _tap(tester, _key('guided-next'));
    await _reachAll(tester, [..._pad, 'pass-finish']);
    for (final digit in '4200'.split('')) {
      await _tap(tester, _key('pad-$digit'));
    }
    await _tap(tester, _key('animal-row-animal-4200'));
    await _reachAll(tester, [..._pad, 'guided-next']);
  }),
};

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  for (final MapEntry(key: name, value: run) in _screens.entries) {
    for (final style in UiStyle.values) {
      for (final size in _sizes) {
        testWidgets(
          '$name: ${style.name} ${size.width.toInt()}x${size.height.toInt()}',
          (tester) async {
            tester.view.physicalSize = size;
            tester.view.devicePixelRatio = 1;
            addTearDown(tester.view.reset);
            await run(tester, style, 1);
            expect(tester.takeException(), isNull);
            await tester.pumpWidget(const SizedBox());
          },
        );
      }
    }
    // Celular pequeno com a letra do aparelho aumentada.
    testWidgets('$name: guided 360x640 com letra 1,3', (tester) async {
      tester.view.physicalSize = const Size(360, 640);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await run(tester, UiStyle.guided, 1.3);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    });
  }
}
