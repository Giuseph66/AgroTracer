import 'dart:ui' show lerpDouble;

import 'package:flutter/material.dart';

/// Vaca de lado, cheia, para escolher pelo desenho: do osso aparente à redonda,
/// e com ou sem bezerro na barriga.
class CowDrawing extends StatelessWidget {
  const CowDrawing({
    super.key,
    required this.color,
    required this.back,
    this.score = 3,
    this.calf,
    this.size = 88,
  });

  /// 1 (muito magra) a 5 (muito gorda).
  final int score;

  /// Nulo sem janela na barriga; verdadeiro mostra o bezerro, falso o vazio.
  final bool? calf;

  final Color color;

  /// Cor do fundo: costelas e janela são recortadas com ela.
  final Color back;
  final double size;

  @override
  Widget build(BuildContext context) => CustomPaint(
    size: Size(size * 1.25, size),
    painter: _CowPainter(score, calf, color, back),
  );
}

class _CowPainter extends CustomPainter {
  const _CowPainter(this.score, this.calf, this.color, this.back);

  final int score;
  final bool? calf;
  final Color color;
  final Color back;

  @override
  void paint(Canvas canvas, Size size) {
    // Desenhada numa caixa de 125 x 100.
    canvas.scale(size.width / 125, size.height / 100);
    // Com janela a barriga é funda, para o recorte caber dentro dela.
    _cow(canvas, calf == null ? (score - 1) / 4 : .85, color);
    final cut = Paint()
      ..color = back
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round;
    // Costelas só na magra.
    final ribs = score == 1
        ? 4
        : score == 2
        ? 2
        : 0;
    for (var i = 0; i < ribs; i++) {
      final x = 52.0 + i * 10 + (score == 2 ? 10 : 0);
      canvas.drawPath(
        Path()
          ..moveTo(x, 34)
          ..quadraticBezierTo(x - 5, 41, x - 3, 50),
        cut,
      );
    }
    if (calf case final full?) {
      const centre = Offset(68, 49);
      canvas.drawCircle(centre, 17, Paint()..color = back);
      if (full) {
        canvas
          ..save()
          ..translate(centre.dx - 14, centre.dy - 12)
          ..scale(.23);
        _cow(canvas, .5, color);
        canvas.restore();
      }
    }
  }

  static void _cow(Canvas canvas, double fat, Color color) {
    double mix(double thin, double round) => lerpDouble(thin, round, fat)!;
    final fill = Paint()..color = color;
    final limb = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = mix(5, 9);
    final body = Path()
      // Cernelha, lombo e a ponta da anca, saliente na magra.
      ..moveTo(36, mix(27, 24))
      ..quadraticBezierTo(62, mix(40, 12), 92, mix(22, 24))
      ..lineTo(mix(108, 106), mix(34, 30))
      ..quadraticBezierTo(mix(100, 122), mix(46, 52), 104, 64)
      ..lineTo(92, mix(58, 68))
      // Barriga: encolhida na magra, baixa na gorda.
      ..quadraticBezierTo(66, mix(38, 96), 44, mix(56, 70))
      ..quadraticBezierTo(34, mix(58, 66), mix(32, 28), mix(46, 54))
      // Pescoço até a cabeça.
      ..lineTo(24, mix(40, 46))
      ..lineTo(18, 30)
      ..close();
    canvas.drawPath(body, fill);
    // Cabeça, focinho, chifre e orelha.
    canvas.drawPath(
      Path()
        ..moveTo(26, 22)
        ..lineTo(14, 22)
        ..lineTo(3, 40)
        ..quadraticBezierTo(4, 48, 12, 46)
        ..lineTo(28, 34)
        ..close(),
      fill,
    );
    canvas.drawPath(
      Path()
        ..moveTo(19, 23)
        ..quadraticBezierTo(14, 12, 22, 9),
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeWidth = 3.5,
    );
    canvas.drawOval(const Rect.fromLTWH(26, 17, 11, 7), fill);
    // Pernas e rabo.
    for (final (top, foot) in [(36.0, 34.0), (47.0, 49.0)]) {
      canvas.drawLine(Offset(top, 56), Offset(foot, 92), limb);
    }
    for (final (top, foot) in [(90.0, 87.0), (102.0, 104.0)]) {
      canvas.drawLine(Offset(top, 56), Offset(foot, 92), limb);
    }
    canvas.drawPath(
      Path()
        ..moveTo(106, mix(34, 31))
        ..quadraticBezierTo(122, 40, 117, 68),
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeWidth = 3,
    );
    canvas.drawOval(const Rect.fromLTWH(113, 64, 8, 13), fill);
  }

  @override
  bool shouldRepaint(_CowPainter old) =>
      old.score != score ||
      old.calf != calf ||
      old.color != color ||
      old.back != back;
}
