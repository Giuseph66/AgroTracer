import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/ui_profile/ui_action.dart';
import 'package:traceagro_app/core/ui_profile/ui_profile.dart';
import 'package:traceagro_app/features/areas/move_screen.dart';
import 'package:traceagro_app/features/death/death_screen.dart';
import 'package:traceagro_app/features/home/home_actions.dart';
import 'package:traceagro_app/features/notice/notice_screen.dart';
import 'package:traceagro_app/features/pass/pass_screen.dart';
import 'package:traceagro_app/features/shipment/loading_screen.dart';
import 'package:traceagro_app/features/shipment/shipment_screen.dart';
import 'package:traceagro_app/features/shortcuts/shortcut_actions.dart';

import 'support/test_session.dart';

Set<String> _home(AuthSession auth) => {
  for (final profile in UiProfile.values)
    ...homeActionsFor(homeActionCatalog, profile, auth).map((a) => a.id),
};

Set<String> _shortcuts(AuthSession auth) =>
    allowedShortcuts(auth).map((UiAction a) => a.id).toSet();

final _everythingOff = <String, String>{
  for (final part in ['HEALTH', 'PADDOCKS', 'TROUGH', 'SHIPMENTS', 'CHIP'])
    part: 'VIEW',
};

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test(
    'veterinário com Sanidade desligada segue com morte, aviso e cocho',
    () async {
      for (final state in ['VIEW', 'HIDE']) {
        final auth = await signedInSession(['VETE'], plan: {'HEALTH': state});
        expect(_home(auth), containsAll(['death', 'trough', 'animals']));
        expect(_home(auth), isNot(contains('vaccination')));
        expect(_shortcuts(auth), containsAll(['notice', 'trough']));
        expect(_shortcuts(auth), isNot(contains('brucellosis')));
        expect(deathAccess.allows(auth), isTrue);
        expect(noticeAccess.allows(auth), isTrue);
      }
    },
  );

  test('o plano nunca tira o que fecha o que está aberto', () async {
    for (final role in ['OPER', 'PROD', 'TECN', 'VETE']) {
      final full = _home(await signedInSession([role]));
      final limited = _home(
        await signedInSession([role], plan: _everythingOff),
      );
      expect(
        full.difference(limited).difference({'vaccination', 'trough'}),
        isEmpty,
        reason: role,
      );
      // Receber o gado mora em Embarques; nascimento e morte encerram fatos.
      for (final id in ['shipments', 'birth', 'death', 'read']) {
        expect(limited.contains(id), full.contains(id), reason: '$role $id');
      }
    }
  });

  test('cada parte desligada tira só a ação que cria', () async {
    final auth = await signedInSession(['TECN'], plan: _everythingOff);
    expect(loadingAccess.allows(auth), isFalse);
    expect(moveAccess.allows(auth), isFalse);
    expect(passAccess(PassService.vaccinate).allows(auth), isFalse);
    expect(passAccess(PassService.move).allows(auth), isFalse);
    expect(passAccess(PassService.weigh).allows(auth), isTrue);
    expect(passAccess(PassService.official).allows(auth), isTrue);
  });

  test(
    'embarques: com coisa aberta recebe; sem nada e "não aparece", some',
    () async {
      // O servidor troca "não aparece" por "só consulta" enquanto há embarque
      // aberto na origem ou no destino.
      final view = await signedInSession(['OPER'], plan: {'SHIPMENTS': 'VIEW'});
      expect(_home(view), contains('shipments'));
      expect(receiveAccess.allows(view), isTrue);
      expect(loadingAccess.allows(view), isFalse);
      final hidden = await signedInSession(
        ['OPER'],
        plan: {'SHIPMENTS': 'HIDE'},
      );
      expect(_home(hidden), isNot(contains('shipments')));
    },
  );

  test('pastos: só consulta mantém o bloco, não aparece tira', () async {
    final view = await signedInSession(['OPER'], plan: {'PADDOCKS': 'VIEW'});
    expect(_home(view), contains('paddocks'));
    final hidden = await signedInSession(['OPER'], plan: {'PADDOCKS': 'HIDE'});
    expect(_home(hidden), isNot(contains('paddocks')));
  });

  test('plano trocado com o app aberto vale sem entrar de novo', () async {
    final auth = await signedInSession(['TECN']);
    expect(moveAccess.allows(auth), isTrue);
    auth.followPrincipal(
      http.Response(
        jsonEncode({
          'data': {
            'actorId': 'actor-1',
            'uiMode': null,
            'plan': {
              'states': {'PADDOCKS': 'VIEW'},
            },
          },
        }),
        200,
      ),
    );
    expect(moveAccess.allows(auth), isFalse);
  });
}
