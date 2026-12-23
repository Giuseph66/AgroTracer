import 'package:flutter_test/flutter_test.dart';
import 'package:traceagro_app/core/sync/event_envelope.dart';

String _first(String name) => EventIdentity(
  organizationId: 'o',
  actorId: 'a',
  deviceId: 'd',
  propertyId: 'p',
  appVersion: '1',
  actorName: name,
).firstName;

void main() {
  test('a saudação chama pelo nome, com o tratamento junto', () {
    expect(_first('Dra. Carla Souza'), 'Dra. Carla');
    expect(_first('João P.'), 'João');
    expect(_first('  Motorista Lab'), 'Motorista');
    expect(_first('Dra.'), 'Dra.');
    expect(_first(''), '');
  });
}
