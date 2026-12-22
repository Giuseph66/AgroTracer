import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/theme/tokens.dart';

/// O cocho visto de lado, com o monte de trato na altura da nota: a pessoa
/// compara com o que está vendo, sem precisar ler a escala.
class TroughPicture extends StatelessWidget {
  const TroughPicture({
    super.key,
    required this.score,
    this.width = 132,
    this.onYellow = false,
    this.pour = false,
  });

  /// De 0 (lambido) a 5 (cheio).
  final num score;
  final double width;

  /// Dentro de um cartão marcado, onde o amarelo do trato sumiria.
  final bool onYellow;

  /// Enche até a nota quando aparece (só na conferência: uma vez por tela).
  final bool pour;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(begin: pour ? 0 : score / 5, end: score / 5),
    duration: pour && !MediaQuery.disableAnimationsOf(context)
        ? const Duration(milliseconds: 500)
        : Duration.zero,
    curve: Curves.easeOutCubic,
    builder: (context, level, _) => CustomPaint(
      size: Size(width, width * .62),
      painter: _TroughPainter(
        level: level,
        line: onYellow ? TaColors.stamp : TaColors.ink,
        inside: onYellow
            ? TaColors.stamp.withValues(alpha: .12)
            : TaColors.paperDim,
        feed: onYellow ? TaColors.stamp : TaColors.tagYellow,
        grain: onYellow ? TaColors.tagYellow : TaColors.stamp,
      ),
    ),
  );
}

class _TroughPainter extends CustomPainter {
  const _TroughPainter({
    required this.level,
    required this.line,
    required this.inside,
    required this.feed,
    required this.grain,
  });

  /// 0 = vazio, 1 = monte acima da borda.
  final double level;
  final Color line;
  final Color inside;
  final Color feed;
  final Color grain;

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;
    final stroke = w * .035;
    final top = h * .34;
    final bottom = h * .82;
    final left = stroke;
    final right = w - stroke;
    final slope = w * .1;

    // Corte do cocho: boca larga, fundo estreito, sem tampa.
    final box = Path()
      ..moveTo(left, top)
      ..lineTo(left + slope, bottom)
      ..lineTo(right - slope, bottom)
      ..lineTo(right, top);
    canvas.drawPath(Path.from(box)..close(), Paint()..color = inside);

    if (level > 0) {
      // O monte sobe do fundo; no 5 passa da borda.
      final height = (bottom - h * .1) * level;
      final crest = bottom - height;
      final low = math.min(bottom - height * .55, bottom - stroke);
      final heap = Path()
        ..moveTo(0, bottom)
        ..lineTo(0, low)
        ..cubicTo(w * .2, low, w * .22, crest, w * .38, crest)
        ..cubicTo(
          w * .5,
          crest,
          w * .52,
          low - (low - crest) * .55,
          w * .62,
          low - (low - crest) * .6,
        )
        ..cubicTo(w * .76, low - (low - crest) * .7, w * .8, low, w, low)
        ..lineTo(w, bottom)
        ..close();
      // Acima da borda o monte não tem parede: só o que cabe na boca.
      final room = Path()
        ..moveTo(left + w * .06, 0)
        ..lineTo(left, top)
        ..lineTo(left + slope, bottom)
        ..lineTo(right - slope, bottom)
        ..lineTo(right, top)
        ..lineTo(right - w * .06, 0)
        ..close();
      canvas
        ..save()
        ..clipPath(room)
        ..drawPath(heap, Paint()..color = feed);
      final speck = Paint()
        ..color = grain.withValues(alpha: .55)
        ..strokeWidth = stroke * .55
        ..strokeCap = StrokeCap.round;
      canvas.clipPath(heap);
      for (var i = 0; i < 26; i++) {
        final x = w * (.12 + .77 * ((i * 7) % 26) / 26);
        final y = bottom - h * .05 - (h * .7) * ((i * 11) % 26) / 26;
        canvas.drawLine(Offset(x, y), Offset(x + w * .025, y - h * .02), speck);
      }
      canvas.restore();
    }

    final wood = Paint()
      ..color = line
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas.drawPath(box, wood);
    for (final x in [w * .26, w * .74]) {
      canvas.drawLine(Offset(x, bottom), Offset(x, h - stroke / 2), wood);
    }
  }

  @override
  bool shouldRepaint(_TroughPainter old) =>
      old.level != level ||
      old.line != line ||
      old.inside != inside ||
      old.feed != feed;
}
