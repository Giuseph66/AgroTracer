import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:traceagro_app/data/api_client.dart';
import 'package:traceagro_app/domain/models.dart';

void main() {
  test(
    '401 encerra a sessão antes de manter dados protegidos na tela',
    () async {
      var unauthorized = false;
      final api = ApiClient(
        baseUrl: 'https://base.traceagro.test',
        tokenProvider: () => 'token',
        onUnauthorized: () => unauthorized = true,
        client: MockClient((_) async => http.Response('{}', 401)),
      );

      await expectLater(
        api.animals('property-1'),
        throwsA(isA<SessionExpiredException>()),
      );

      expect(unauthorized, isTrue);
      api.close();
    },
  );

  // Regressão: animal com carência virava "quarentena", e o morto com carência
  // voltava a aparecer como se estivesse na fazenda.
  test('carência não é quarentena, e morto continua morto', () async {
    final until = DateTime.now().add(const Duration(days: 9)).toIso8601String();
    Map<String, Object?> row(String id, String status, bool quarantined) => {
      'animalId': id,
      'sex': 'F',
      'lifecycleStatus': status,
      'quarantined': quarantined,
      'withdrawalUntil': until,
    };
    final api = ApiClient(
      baseUrl: 'http://api.test',
      client: MockClient(
        (_) async => http.Response(
          jsonEncode({
            'data': [
              row('a', 'ACTIVE', false),
              row('b', 'ACTIVE', true),
              row('c', 'DEAD', true),
              row('d', 'IN_TRANSIT', false),
            ],
          }),
          200,
        ),
      ),
    );
    addTearDown(api.close);
    final animals = await api.animals('p1');
    expect(animals.map((a) => a.status), [
      LifecycleStatus.active,
      LifecycleStatus.quarantined,
      LifecycleStatus.dead,
      LifecycleStatus.inTransit,
    ]);
    expect(animals.first.inWithdrawal, isTrue);
  });
}
