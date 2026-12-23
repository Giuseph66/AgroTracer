import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:traceagro_app/core/sync/event_envelope.dart';

void main() {
  // A plataforma compara esta versão para dizer quem precisa atualizar.
  test('a versão enviada nos registros é a do aplicativo', () {
    final line = File(
      'pubspec.yaml',
    ).readAsLinesSync().firstWhere((line) => line.startsWith('version: '));
    expect(line.substring(9).split('+').first, DevIdentity.appVersion);
  });
}
