import 'dart:async';

import 'package:traceagro_app/core/tracking/position_source.dart';

/// GPS de mentira: o teste diz onde está e o que o sistema recusa.
class FakePositions implements PositionSource {
  TrackingBlock? block;
  Duration? interval;

  /// Vezes em que se pediu a posição ao aparelho.
  int requests = 0;

  /// Vezes em que a permissão foi pedida à pessoa.
  int asked = 0;

  /// Segura a resposta do sistema até completar.
  Completer<void>? hold;
  final opened = <TrackingBlock>[];
  StreamController<TripPoint>? _points;

  bool get watching => _points?.hasListener ?? false;

  void emit(TripPoint point) => _points?.add(point);
  void fail() => _points?.addError(StateError('GPS desligado'));

  @override
  Future<TrackingBlock?> ready({required bool ask}) async {
    if (ask) asked++;
    await hold?.future;
    return block;
  }

  @override
  Stream<TripPoint> watch(Duration interval) {
    this.interval = interval;
    requests++;
    // O `cancel` devolve um futuro da zona do teste: o padrão é da zona raiz e
    // o relógio falso não o alcança.
    return (_points = StreamController(
      sync: true,
      onCancel: () async {},
    )).stream;
  }

  @override
  Future<void> openSettings(TrackingBlock block) async => opened.add(block);
}
