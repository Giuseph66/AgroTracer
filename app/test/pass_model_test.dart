import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/data/api_client.dart';
import 'package:traceagro_app/data/herd_repository.dart';
import 'package:traceagro_app/domain/models.dart';

/// Campos novos da API (migração 014): nascimento, última dose de brucelose e
/// o alvo do produto, da resposta ao cache e de volta.
void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  HerdRepository herd(MockClient client) => HerdRepository(
    api: ApiClient(baseUrl: 'https://base.traceagro.test', client: client),
    propertyIdProvider: () => 'property-1',
  );

  test('vem da API e sobrevive ao cache', () async {
    final online = herd(
      MockClient((request) async {
        final path = request.url.path;
        final data = path.endsWith('/animals')
            ? [
                {
                  'animalId': 'a1',
                  'visualTagNumber': '11',
                  'sex': 'F',
                  // A API devolve a data como instante à meia-noite local.
                  'birthDate': '2026-08-31T03:00:00.000Z',
                  'brucellosisVaccinatedAt': '2026-12-01T12:00:00.000Z',
                },
              ]
            : path.endsWith('/vet-products')
            ? [
                {
                  'code': 'B19',
                  'name': 'Brucelose B19',
                  'target': 'BRUCELLOSIS',
                },
                {'code': 'IVM', 'name': 'Ivermectina', 'target': null},
              ]
            : <Object>[];
        return http.Response(jsonEncode({'data': data}), 200);
      }),
    );
    await online.refresh();
    final offline = herd(MockClient((_) async => http.Response('', 500)));
    await offline.restoreCache();

    for (final repository in [online, offline]) {
      final animal = repository.animals.single;
      expect(animal.birthDate, DateTime(2026, 8, 31));
      expect(animal.brucellosisVaccinatedAt, DateTime.utc(2026, 12, 1, 12));
      expect(repository.vetProducts.map((p) => p.target), [
        'BRUCELLOSIS',
        null,
      ]);
    }

    // Efeito local de outro fato não pode apagar o que veio do servidor.
    offline.applyLocalWeighing('a1', 120);
    offline.applyLocalIdentifier('a1', officialAnimalId: '076 000000000001');
    final changed = offline.animals.single;
    expect(changed.birthDate, DateTime(2026, 8, 31));
    expect(changed.brucellosisVaccinatedAt, isNotNull);
    expect(changed.officialAnimalId, '076 000000000001');
  });

  test('cache antigo, sem os campos, continua lendo', () async {
    SharedPreferences.setMockInitialValues({
      'traceagro.herd-cache.v2.property-1': jsonEncode({
        'animals': [
          {
            'animalId': 'a1',
            'visualTagNumber': '11',
            'rfidCode': '',
            'sex': 'F',
            'breed': '',
            'lot': '',
            'status': 'active',
          },
        ],
        'vetProducts': [
          {'code': 'IVM', 'name': 'Ivermectina'},
        ],
      }),
    });
    final repository = herd(MockClient((_) async => http.Response('', 500)));
    await repository.restoreCache();

    expect(repository.animals.single.birthDate, isNull);
    expect(repository.animals.single.brucellosisVaccinatedAt, isNull);
    expect(repository.vetProducts.single.target, isNull);
  });

  test('cria cadastrada no aparelho guarda o nascimento', () {
    final repository = herd(MockClient((_) async => http.Response('', 500)));
    repository.applyLocalRegistration(
      animalId: 'a2',
      visualTagNumber: '22',
      sex: 'F',
      birthDate: DateTime(2026, 7, 5, 14, 30),
    );
    expect(repository.animals.single.birthDate, DateTime(2026, 7, 5));
  });

  test('brucelose: de completar 3 até a véspera de completar 8', () {
    final born = DateTime(2026, 4, 15);
    expect(inBrucellosisAge(born, DateTime(2026, 7, 14)), isFalse);
    expect(inBrucellosisAge(born, DateTime(2026, 7, 15)), isTrue);
    expect(inBrucellosisAge(born, DateTime(2026, 12, 14, 23)), isTrue);
    expect(inBrucellosisAge(born, DateTime(2026, 12, 15)), isFalse);
  });

  // Os mesmos casos do teste do site.
  test('meses completos de quem nasceu no fim do mês', () {
    expect(completedMonths(DateTime(2026, 5, 31), DateTime(2027, 1, 30)), 7);
    expect(completedMonths(DateTime(2026, 5, 31), DateTime(2027, 1, 31)), 8);
    expect(completedMonths(DateTime(2026, 6, 30), DateTime(2027, 2, 28)), 7);
    expect(completedMonths(DateTime(2026, 6, 30), DateTime(2027, 3, 1)), 8);
    expect(completesMonths(DateTime(2026, 6, 30), 8), DateTime(2027, 3, 1));
    expect(completesMonths(DateTime(2026, 5, 31), 8), DateTime(2027, 1, 31));
    expect(completesMonths(DateTime(2026, 8, 31), 3), DateTime(2026, 12, 1));
  });
}
