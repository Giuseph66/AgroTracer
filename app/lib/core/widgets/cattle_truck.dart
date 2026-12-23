import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import '../theme/tokens.dart';

/// Caminhão boiadeiro visto de lado, com o teto e a traseira aparecendo para
/// dar volume. Vira para a direita; [travelled] é quanto ele andou, para as
/// rodas girarem.
class CattleTruck extends StatelessWidget {
  const CattleTruck({
    super.key,
    required this.width,
    this.travelled = 0,
    this.cab,
  });

  final double width;
  final double travelled;

  /// Cor da cabine; sobre amarelo ela precisa ser escura.
  final Color? cab;

  @override
  Widget build(BuildContext context) => CustomPaint(
    size: Size(width, width * .5),
    painter: _TruckPainter(cab ?? TaColors.tagYellow, travelled),
  );
}

class _TruckPainter extends CustomPainter {
  _TruckPainter(this.cab, this.travelled);

  final Color cab;
  final double travelled;

  @override
  void paint(Canvas canvas, Size size) {
    // Desenhado em 200 × 100.
    canvas.scale(size.width / 200);
    Color dark(Color c, double t) => Color.lerp(c, TaColors.stamp, t)!;
    Color light(Color c, double t) => Color.lerp(c, TaColors.paperInk, t)!;
    Paint fill(Color c) => Paint()..color = c;
    Paint face(Rect r, Color c) => Paint()
      ..shader = ui.Gradient.linear(r.topCenter, r.bottomCenter, [
        light(c, .18),
        dark(c, .18),
      ]);
    Path quad(List<double> p) => Path()
      ..moveTo(p[0], p[1])
      ..lineTo(p[2], p[3])
      ..lineTo(p[4], p[5])
      ..lineTo(p[6], p[7])
      ..close();

    canvas.drawOval(
      const Rect.fromLTWH(4, 86, 194, 12),
      Paint()
        ..color = const Color(0x55000000)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4),
    );
    // Chassi.
    canvas.drawRect(const Rect.fromLTWH(10, 70, 176, 7), fill(TaColors.stamp));

    // Carroceria boiadeira: teto, traseira e a lateral de ripas.
    final wood = TaColors.sage;
    canvas.drawPath(
      quad([8, 20, 18, 10, 136, 10, 126, 20]),
      fill(light(wood, .35)),
    );
    canvas.drawPath(
      quad([126, 20, 136, 10, 136, 62, 126, 72]),
      fill(dark(wood, .45)),
    );
    const side = Rect.fromLTRB(8, 20, 126, 72);
    canvas.drawRect(side, face(side, wood));
    // O gado aparece entre as ripas.
    canvas.save();
    canvas.clipRect(const Rect.fromLTRB(13, 27, 121, 52));
    canvas.drawRect(side, fill(dark(wood, .72)));
    for (final x in const [30.0, 66.0, 101.0]) {
      final hide = fill(x == 66 ? light(TaColors.clay, .1) : TaColors.paperInk);
      canvas.drawOval(
        Rect.fromCenter(center: Offset(x, 49), width: 30, height: 26),
        hide,
      );
      canvas.drawCircle(Offset(x + 11, 39), 7.5, hide);
      canvas.drawCircle(Offset(x + 13, 38), 1.4, fill(TaColors.stamp));
      final horn = Paint()
        ..color = TaColors.paperInkSoft
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeWidth = 2;
      canvas.drawArc(
        Rect.fromCircle(center: Offset(x + 11, 31), radius: 6),
        0,
        math.pi,
        false,
        horn,
      );
    }
    canvas.restore();
    for (final y in const [27.0, 35.5, 44.0, 52.0]) {
      canvas.drawRect(
        Rect.fromLTWH(10, y - 1.4, 114, 2.8),
        fill(light(wood, .12)),
      );
    }
    for (var x = 13.0; x <= 121; x += 21.6) {
      canvas.drawRect(Rect.fromLTWH(x - 2, 22, 4, 48), fill(dark(wood, .25)));
    }

    // Cabine.
    canvas.drawPath(
      quad([134, 30, 144, 21, 174, 21, 164, 30]),
      fill(light(cab, .35)),
    );
    final body = Path()
      ..moveTo(134, 76)
      ..lineTo(134, 34)
      ..quadraticBezierTo(134, 30, 138, 30)
      ..lineTo(165, 30)
      ..quadraticBezierTo(170, 30, 173, 35)
      ..lineTo(184, 52)
      ..quadraticBezierTo(192, 54, 192, 62)
      ..lineTo(192, 76)
      ..close();
    canvas.drawPath(body, face(const Rect.fromLTRB(134, 30, 192, 76), cab));
    final window = quad([142, 36, 165, 36, 177, 53, 142, 53]);
    canvas.drawPath(
      window,
      face(const Rect.fromLTRB(142, 36, 177, 53), TaColors.sky),
    );
    canvas.drawPath(
      quad([148, 36, 154, 36, 146, 53, 142, 50]),
      fill(const Color(0x44FFFFFF)),
    );
    canvas.drawRect(const Rect.fromLTWH(150, 57, 8, 2.4), fill(TaColors.stamp));
    canvas.drawRRect(
      RRect.fromLTRBR(184, 61, 193, 68, const Radius.circular(2)),
      fill(TaColors.paperInk),
    );
    canvas.drawRect(const Rect.fromLTWH(180, 73, 15, 5), fill(TaColors.stamp));

    // Rodas.
    final turn = travelled / (13 * size.width / 200);
    for (final x in const [30.0, 58.0, 164.0]) {
      final c = Offset(x, 78);
      canvas.drawCircle(c, 13, fill(TaColors.stamp));
      canvas.drawCircle(c, 6.5, fill(TaColors.paperInkSoft));
      for (var i = 0; i < 3; i++) {
        final a = turn + i * math.pi / 3;
        final d = Offset(math.cos(a), math.sin(a)) * 6;
        canvas.drawLine(c - d, c + d, fill(TaColors.stamp)..strokeWidth = 1.6);
      }
      canvas.drawCircle(c, 2.2, fill(TaColors.stamp));
    }
  }

  @override
  bool shouldRepaint(_TruckPainter old) =>
      old.cab != cab || old.travelled != travelled;
}

/// A viagem em desenho: a estrada da fazenda até o destino, com o boiadeiro
/// percorrendo conforme [progress] vai de 0 a 1.
class RouteScene extends StatelessWidget {
  const RouteScene({super.key, required this.progress});

  final double progress;

  static Path _road(Size s) {
    Offset p(double x, double y) => Offset(s.width * x, s.height * y);
    final a = p(.1, .7), b = p(.6, .7), c = p(.4, .62), d = p(.72, .52);
    final e = p(.98, .44), f = p(.2, .42), g = p(.88, .32);
    return Path()
      ..moveTo(a.dx, a.dy)
      ..cubicTo(b.dx, b.dy, c.dx, c.dy, d.dx, d.dy)
      ..cubicTo(e.dx, e.dy, f.dx, f.dy, g.dx, g.dy);
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final size = box.biggest;
      final metric = _road(size).computeMetrics().first;
      final at = metric.getTangentForOffset(metric.length * progress)!;
      final truck = math.min(size.width * .3, 150.0);
      // Em curva para a esquerda o caminhão se vira, sem ficar de cabeça
      // para baixo.
      final back = at.vector.dx < 0;
      final tilt = math.atan(at.vector.dy / (at.vector.dx.abs() + 1e-6));
      return ColoredBox(
        color: TaColors.pastureDeep,
        child: Stack(
          children: [
            Positioned.fill(
              child: CustomPaint(painter: _RoutePainter(progress)),
            ),
            Positioned(
              left: at.position.dx - truck / 2,
              top: at.position.dy - truck * .46,
              child: Transform(
                alignment: const Alignment(0, .7),
                transform: Matrix4.identity()
                  ..rotateZ(back ? -tilt : tilt)
                  ..scaleByDouble(back ? -1 : 1, 1, 1, 1),
                child: CattleTruck(
                  width: truck,
                  travelled: metric.length * progress,
                ),
              ),
            ),
          ],
        ),
      );
    },
  );
}

class _RoutePainter extends CustomPainter {
  _RoutePainter(this.progress);

  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    final road = RouteScene._road(size);
    Paint line(Color c, double w) => Paint()
      ..color = c
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = w;
    // Piquetes ao fundo, em colmeia apagada.
    const r = 46.0;
    final step = r * math.sqrt(3);
    for (var row = 0; row * r * 1.5 < size.height + r; row++) {
      for (
        var x = row.isOdd ? step / 2 : 0.0;
        x < size.width + step;
        x += step
      ) {
        final hex = Path();
        for (var i = 0; i < 6; i++) {
          final p = Offset(
            x + r * math.sin(i * math.pi / 3),
            row * r * 1.5 - r * math.cos(i * math.pi / 3),
          );
          i == 0 ? hex.moveTo(p.dx, p.dy) : hex.lineTo(p.dx, p.dy);
        }
        canvas.drawPath(
          hex..close(),
          line(TaColors.paperInk.withValues(alpha: .05), 1.5),
        );
      }
    }
    canvas.drawPath(road, line(TaColors.pasture, 34));
    canvas.drawPath(road, line(TaColors.paperInk.withValues(alpha: .1), 26));
    final metric = road.computeMetrics().first;
    canvas.drawPath(
      metric.extractPath(0, metric.length * progress),
      line(TaColors.tagYellow, 5),
    );
    for (var d = 8.0; d < metric.length; d += 22) {
      if (d < metric.length * progress) continue;
      canvas.drawPath(
        metric.extractPath(d, d + 10),
        line(TaColors.paperInkSoft, 3),
      );
    }
    // Saída e chegada.
    for (final (offset, done) in [
      (0.0, true),
      (metric.length, progress > .98),
    ]) {
      final at = metric.getTangentForOffset(offset)!.position;
      canvas.drawCircle(
        at,
        15,
        Paint()..color = done ? TaColors.tagYellow : TaColors.paperInkSoft,
      );
      canvas.drawCircle(at, 6, Paint()..color = TaColors.pastureDeep);
    }
  }

  @override
  bool shouldRepaint(_RoutePainter old) => old.progress != progress;
}
