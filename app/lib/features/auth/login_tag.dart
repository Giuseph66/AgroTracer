import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/theme/tokens.dart';

/// O brinco que o boi da marca usa, em tamanho de tela: é nele que se entra.
/// Ombros que afinam até o alto e um furo de verdade, por onde se vê o fundo.
///
/// Balança uma vez pelo furo quando é pendurado ([entrance]) e a cada vez que
/// [swing] muda (entrada recusada). Com as animações do aparelho desligadas,
/// fica parado.
class LoginTag extends StatefulWidget {
  const LoginTag({
    super.key,
    required this.child,
    this.swing = 0,
    this.entrance = false,
  });

  final Widget child;
  final int swing;
  final bool entrance;

  @override
  State<LoginTag> createState() => _LoginTagState();
}

class _LoginTagState extends State<LoginTag>
    with SingleTickerProviderStateMixin {
  late final _motion = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );
  bool _hung = false;

  void _swing() {
    if (MediaQuery.disableAnimationsOf(context)) return;
    _motion.forward(from: 0);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_hung) return;
    _hung = true;
    if (widget.entrance) _swing();
  }

  @override
  void didUpdateWidget(LoginTag oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.swing != widget.swing) _swing();
  }

  @override
  void dispose() {
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _motion,
    builder: (context, child) {
      final t = _motion.value;
      // Vai e volta perdendo força, e termina exatamente no prumo.
      final angle = math.sin(t * math.pi * 4) * (1 - t) * (1 - t) * .06;
      return Transform.rotate(
        angle: angle,
        alignment: Alignment.topCenter,
        origin: const Offset(0, _TagPainter.holeY),
        child: child,
      );
    },
    child: CustomPaint(
      painter: _TagPainter(TaColors.palette),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          TaSpace.md - TaSpace.xs,
          _TagPainter.neck + TaSpace.sm,
          TaSpace.md - TaSpace.xs,
          TaSpace.md - TaSpace.xs,
        ),
        child: widget.child,
      ),
    ),
  );
}

class _TagPainter extends CustomPainter {
  _TagPainter(this.palette);

  final TaPalette palette;

  /// Medidas fixas: a placa cresce com o conteúdo sem deformar o pescoço.
  static const neck = 38.0;
  static const holeY = 21.0;
  static const _hole = 9.0;
  static const _slope = 8.0;
  static const _corner = 28.0;
  static const _depth = 5.0;

  /// Contorno da placa, sem o furo.
  Path _outline(Size size) {
    final w = size.width;
    final h = size.height;
    final half = math.min(60.0, w * .2);
    final left = w / 2 - half;
    final right = w / 2 + half;
    final body = neck + _slope;
    final plate = Path()
      ..moveTo(left, 20)
      ..cubicTo(left, 7, left + 9, 0, left + 24, 0)
      ..lineTo(right - 24, 0)
      ..cubicTo(right - 9, 0, right, 7, right, 20)
      // ombro direito
      ..cubicTo(right, neck - 6, right + 8, neck - 2, right + 30, neck)
      ..lineTo(w - _corner, body - 1)
      ..quadraticBezierTo(w, body, w, body + _corner)
      ..lineTo(w, h - _corner)
      ..quadraticBezierTo(w, h, w - _corner, h)
      ..lineTo(_corner, h)
      ..quadraticBezierTo(0, h, 0, h - _corner)
      ..lineTo(0, body + _corner)
      ..quadraticBezierTo(0, body, _corner, body - 1)
      ..lineTo(left - 30, neck)
      ..cubicTo(left - 8, neck - 2, left, neck - 6, left, 20)
      ..close();
    return plate;
  }

  @override
  void paint(Canvas canvas, Size size) {
    final outline = _outline(size);
    final center = Offset(size.width / 2, holeY);
    final hole = Rect.fromCircle(center: center, radius: _hole);
    // Par-ímpar: o furo fica vazado nas duas camadas, no mesmo lugar.
    Path punched(Path path) => Path.from(path)
      ..fillType = PathFillType.evenOdd
      ..addOval(hole);
    // Espessura da placa: o amarelo sombreado aparece embaixo, como borracha
    // moldada. Sai dos tokens para valer nas três paletas.
    final side = Color.alphaBlend(
      palette.stamp.withValues(alpha: .34),
      palette.tagYellow,
    );
    canvas.drawPath(
      punched(outline.shift(const Offset(0, _depth))),
      Paint()..color = side,
    );
    canvas.drawPath(punched(outline), Paint()..color = palette.tagYellow);
    // Ressalto em volta do furo.
    canvas.drawCircle(
      center,
      _hole + 2.5,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 5
        ..color = side,
    );
  }

  @override
  bool shouldRepaint(_TagPainter oldDelegate) => oldDelegate.palette != palette;
}

/// Cercas de piquete vistas de cima, bem apagadas, atrás da entrada.
class PaddockBackdrop extends StatelessWidget {
  const PaddockBackdrop({super.key});

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: RepaintBoundary(
      child: CustomPaint(
        size: Size.infinite,
        painter: _PaddockPainter(TaColors.paperInk.withValues(alpha: .07)),
      ),
    ),
  );
}

class _PaddockPainter extends CustomPainter {
  _PaddockPainter(this.color);

  final Color color;

  /// Cercas em fração da tela: divisas de piquete que se encontram, sem
  /// desenhar mapa nenhum.
  static const _fences = [
    [Offset(-.05, .17), Offset(.31, .14), Offset(1.05, .2)],
    [Offset(.31, .14), Offset(.27, -.05)],
    [Offset(.83, .187), Offset(.9, .52), Offset(1.05, .55)],
    [Offset(-.05, .62), Offset(.12, .6), Offset(.2, .83), Offset(-.05, .87)],
    [Offset(.2, .83), Offset(.71, .79), Offset(1.05, .86)],
    [Offset(.9, .52), Offset(.71, .79), Offset(.75, 1.05)],
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final wire = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5
      ..color = color;
    final post = Paint()..color = color;
    for (final fence in _fences) {
      final points = [
        for (final p in fence) Offset(p.dx * size.width, p.dy * size.height),
      ];
      for (var i = 1; i < points.length; i++) {
        final from = points[i - 1];
        final to = points[i];
        canvas.drawLine(from, to, wire);
        final posts = ((to - from).distance / 34).floor();
        for (var j = 0; j <= posts; j++) {
          canvas.drawCircle(
            Offset.lerp(from, to, posts == 0 ? 0 : j / posts)!,
            2.4,
            post,
          );
        }
      }
    }
  }

  @override
  bool shouldRepaint(_PaddockPainter oldDelegate) => oldDelegate.color != color;
}
