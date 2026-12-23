import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/theme/tokens.dart';

/// O sol nascendo na fazenda, o mesmo do login do site. O sol fica sempre
/// atrás da marca ([brand]), que é verde escura: é ele que dá o contraste.
///
/// Parado de propósito: no curral, bateria vale mais que enfeite.
class SunriseBackdrop extends StatelessWidget {
  const SunriseBackdrop({
    super.key,
    required this.brand,
    required this.herd,
    this.repaint,
  });

  /// Chave da marca desenhada por cima; sem marca na tela, não há sol.
  final GlobalKey? brand;

  /// Faixa que a tela reservou embaixo para o rebanho; zero, não coube.
  final double herd;

  /// Enquanto a marca se move, o sol acompanha.
  final Listenable? repaint;

  /// Menos que isto e galinha vira formiga.
  static const leastHerd = 48.0;

  /// Faixa para o rebanho ir de lado a lado, sem passar do tamanho no tablet.
  static double herdFor(double width) =>
      (width / _shape + _soil).clamp(leastHerd, 120.0);

  /// Largura por altura do desenho do rebanho.
  static const _shape = 4.6;
  static const _soil = 8.0;

  @override
  Widget build(BuildContext context) {
    final soil = MediaQuery.paddingOf(context).bottom + _soil;
    return ExcludeSemantics(
      child: RepaintBoundary(
        child: Stack(
          fit: StackFit.expand,
          children: [
            CustomPaint(
              painter: _SunrisePainter(
                palette: TaColors.palette,
                brand: brand,
                soil: herd > 0 ? soil : 0,
                repaint: repaint,
              ),
            ),
            if (herd > 0)
              Positioned(
                left: 0,
                right: 0,
                bottom: soil - 1,
                height: herd - _soil,
                child: Image.asset(
                  'assets/branding/rebanho.png',
                  fit: BoxFit.contain,
                  alignment: Alignment.bottomCenter,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _SunrisePainter extends CustomPainter {
  _SunrisePainter({
    required this.palette,
    required this.brand,
    required this.soil,
    super.repaint,
  });

  final TaPalette palette;
  final GlobalKey? brand;
  final double soil;

  Color _mix(Color from, Color to, double t) => Color.lerp(from, to, t)!;

  /// Lugar da marca nesta tela. Na hora de pintar o layout já terminou.
  Rect? _mark(Size size) {
    final box = brand?.currentContext?.findRenderObject();
    if (box is! RenderBox || !box.hasSize || box.size.isEmpty) return null;
    return box.localToGlobal(Offset.zero) & box.size;
  }

  @override
  void paint(Canvas canvas, Size size) {
    final all = Offset.zero & size;
    canvas.clipRect(all);
    final dusk = _mix(
      palette.pasture,
      _mix(palette.tagYellow, palette.clay, .5),
      .30,
    );
    canvas.drawRect(
      all,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [palette.pastureDeep, palette.pasture, dusk],
          stops: const [0, .55, 1],
        ).createShader(all),
    );

    final mark = _mark(size);
    if (mark != null) _sun(canvas, size, mark);
    _hills(canvas, size, dusk);
    if (soil > 0) {
      canvas.drawRect(
        Rect.fromLTRB(0, size.height - soil, size.width, size.height),
        Paint()..color = _mix(palette.pastureDeep, Colors.black, .45),
      );
    }
  }

  void _sun(Canvas canvas, Size size, Rect mark) {
    final center = mark.center;
    final radius = math.max(mark.width * .56, mark.height * .75);
    final glow = Rect.fromCircle(center: center, radius: radius * 1.9);
    final gold = _mix(palette.tagYellow, palette.paperInk, .35);
    canvas.drawRect(
      glow,
      Paint()
        ..shader = RadialGradient(
          colors: [gold.withValues(alpha: .42), gold.withValues(alpha: 0)],
          stops: const [.45, 1],
        ).createShader(glow),
    );
    _hive(canvas, size, center, radius);
    final disc = Rect.fromCircle(center: center, radius: radius);
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            _mix(
              _mix(palette.tagYellow, palette.paperInk, .72),
              palette.pasture,
              .12,
            ),
            _mix(
              _mix(palette.tagYellow, palette.paperInk, .35),
              palette.pasture,
              .12,
            ),
          ],
        ).createShader(disc),
    );
  }

  /// A rede da rastreabilidade: colmeia de linhas finas no céu, com os nós
  /// acesos, apagando para longe do sol.
  void _hive(Canvas canvas, Size size, Offset sun, double radius) {
    const side = 34.0;
    final step = side * math.sqrt(3);
    final gold = _mix(palette.tagYellow, palette.paperInk, .4);
    final reach = radius * 2.6;
    for (var row = 0; row * side * 1.5 < size.height * .6; row++) {
      for (
        var x = row.isOdd ? step / 2 : 0.0;
        x < size.width + step;
        x += step
      ) {
        final y = row * side * 1.5;
        // Três linhas por casa bastam: as outras são das vizinhas.
        final corners = [
          for (var i = 0; i < 4; i++)
            Offset(
              x + side * math.sin(i * math.pi / 3),
              y - side * math.cos(i * math.pi / 3),
            ),
        ];
        final far = (corners[1] - sun).distance;
        final light = (1 - (far - radius) / (reach - radius)).clamp(0.0, 1.0);
        if (far < radius || light == 0) continue;
        final wire = Paint()
          ..strokeWidth = 1.2
          ..color = gold.withValues(alpha: .26 * light);
        for (var i = 1; i < 4; i++) {
          canvas.drawLine(corners[i - 1], corners[i], wire);
        }
        final node = Paint()..color = gold.withValues(alpha: .75 * light);
        canvas.drawCircle(corners[1], 2.2, node);
        canvas.drawCircle(corners[2], 2.2, node);
      }
    }
  }

  void _hills(Canvas canvas, Size size, Color dusk) {
    for (var layer = 0; layer < 3; layer++) {
      final top = size.height * (.60 + layer * .1);
      final swell = size.height * (.028 - layer * .004);
      final path = Path()..moveTo(0, size.height);
      for (var x = 0.0; x <= size.width + 8; x += 8) {
        final t = x / math.max(size.width, 1) * math.pi * 2;
        path.lineTo(
          x,
          top +
              math.sin(t * (.7 + layer * .35) + layer * 2.1) * swell +
              math.sin(t * (1.9 + layer * .5) + layer) * swell * .35,
        );
      }
      path
        ..lineTo(size.width, size.height)
        ..close();
      final area = Rect.fromLTRB(0, top - swell * 1.4, size.width, size.height);
      canvas.drawPath(
        path,
        Paint()
          ..shader = LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [
              _mix(dusk, palette.pasture, .35 + layer * .15),
              _mix(palette.pasture, dusk, .2 + layer * .3),
            ],
          ).createShader(area),
      );
    }
  }

  /// A marca pode ter mudado de lugar sem que nada daqui mude.
  @override
  bool shouldRepaint(_SunrisePainter oldDelegate) => true;
}
