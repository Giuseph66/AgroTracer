import 'dart:ui' show lerpDouble;

import 'package:flutter/material.dart';

import '../../core/theme/tokens.dart';

/// O boi visto de trás, do osso aparente (1) ao redondo (5): quem não lê
/// escolhe comparando o desenho com o animal no brete.
class BodyDrawing extends StatelessWidget {
  const BodyDrawing(this.score, {super.key, this.size = 96, this.color});

  final int score;
  final double size;
  final Color? color;

  @override
  Widget build(BuildContext context) => CustomPaint(
    size: Size.square(size),
    painter: _BodyPainter(score, color ?? TaColors.ink),
  );
}

class _BodyPainter extends CustomPainter {
  const _BodyPainter(this.score, this.color);

  final int score;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width;
    final fat = (score - 1) / 4;
    double mix(double thin, double round) => lerpDouble(thin, round, fat)! * s;
    final line = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = s * .045
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final mid = s / 2;
    // Ossos do quadril: ponta saliente no magro, somem no gordo.
    final hip = mix(.27, .40);
    final hipY = s * .30;
    final top = mix(.08, .16);
    final bottom = s * .70;
    final body = Path()..moveTo(mid, top);
    for (final side in [-1.0, 1.0]) {
      body
        ..moveTo(mid, top)
        // Da espinha ao quadril: cova no magro, curva cheia no gordo.
        ..quadraticBezierTo(
          mid + side * mix(.05, .36),
          mix(.34, .10),
          mid + side * hip,
          hipY,
        )
        // Do quadril à perna: afunda no magro, estufa no gordo.
        ..quadraticBezierTo(
          mid + side * mix(.04, .58),
          s * .50,
          mid + side * mix(.17, .28),
          bottom,
        )
        ..lineTo(mid + side * mix(.15, .22), s * .95);
    }
    canvas.drawPath(body, line);
    // Entre as pernas e o rabo.
    canvas.drawPath(
      Path()
        ..moveTo(mid - mix(.07, .09), s * .95)
        ..quadraticBezierTo(mid, mix(.52, .66), mid + mix(.07, .09), s * .95),
      line,
    );
    canvas.drawLine(Offset(mid, top), Offset(mid, s * .58), line);
    canvas.drawCircle(Offset(mid, s * .62), s * .035, Paint()..color = color);
    // Costelas só no magro.
    final ribs = score == 1
        ? 3
        : score == 2
        ? 2
        : 0;
    for (var i = 0; i < ribs; i++) {
      final y = s * (.40 + i * .09);
      for (final side in [-1.0, 1.0]) {
        canvas.drawLine(
          Offset(mid + side * s * .05, y - s * .03),
          Offset(mid + side * s * .14, y + s * .02),
          line..strokeWidth = s * .03,
        );
      }
    }
  }

  @override
  bool shouldRepaint(_BodyPainter old) =>
      old.score != score || old.color != color;
}
