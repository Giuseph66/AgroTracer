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
    this.slim = false,
  });

  final Widget child;
  final int swing;
  final bool entrance;

  /// Tela baixa: pescoço e beirada menores, para o teclado caber inteiro.
  final bool slim;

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
        origin: Offset(0, widget.slim ? 22 : 30),
        child: child,
      );
    },
    child: CustomPaint(
      painter: _TagPainter(TaColors.palette, widget.slim),
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          TaSpace.md - TaSpace.xs,
          widget.slim ? 46 : 64,
          TaSpace.md - TaSpace.xs,
          widget.slim ? TaSpace.sm : TaSpace.lg - TaSpace.xs,
        ),
        child: widget.child,
      ),
    ),
  );
}

/// Brinco de gado de verdade: cabeça redonda com o botão de metal, pescoço,
/// ombros largos e a barriga arredondada, com a espessura da borracha moldada.
class _TagPainter extends CustomPainter {
  _TagPainter(this.palette, this.slim);

  final TaPalette palette;
  final bool slim;

  /// Medidas fixas: a placa cresce com o conteúdo sem deformar o pescoço.
  double get neck => slim ? 42 : 58;
  double get holeY => slim ? 22 : 30;
  double get _hole => slim ? 10 : 13;
  double get _depth => slim ? 6 : 9;

  /// Contorno da placa, sem o furo.
  Path _outline(Size size) {
    final w = size.width;
    final h = size.height;
    final head = math.min(slim ? 44.0 : 56.0, w * .18);
    final left = w / 2 - head;
    final right = w / 2 + head;
    const corner = 38.0;
    final belly = slim ? 8.0 : 14.0;
    final top = neck + 10;
    return Path()
      ..moveTo(left, holeY + 4)
      ..cubicTo(left, 2, w / 2 - head * .55, 0, w / 2, 0)
      ..cubicTo(w / 2 + head * .55, 0, right, 2, right, holeY + 4)
      // ombro direito
      ..cubicTo(right, neck - 8, right + 10, neck - 2, right + 34, neck)
      ..lineTo(w - corner, top - 2)
      ..cubicTo(w - 10, top, w, top + 12, w, top + corner)
      ..lineTo(w, h - corner - belly)
      ..cubicTo(w, h - belly - 8, w - 14, h - belly, w - corner, h - belly + 2)
      ..quadraticBezierTo(w / 2, h + belly * .6, corner, h - belly + 2)
      ..cubicTo(14, h - belly, 0, h - belly - 8, 0, h - corner - belly)
      ..lineTo(0, top + corner)
      ..cubicTo(0, top + 12, 10, top, corner, top - 2)
      ..lineTo(left - 34, neck)
      ..cubicTo(left - 10, neck - 2, left, neck - 8, left, holeY + 4)
      ..close();
  }

  @override
  void paint(Canvas canvas, Size size) {
    final outline = _outline(size);
    final center = Offset(size.width / 2, holeY);
    Color shade(Color with_, double alpha) =>
        Color.alphaBlend(with_.withValues(alpha: alpha), palette.tagYellow);
    final side = shade(palette.stamp, .36);
    // Sombra no chão e a espessura da borracha.
    canvas.drawPath(
      outline.shift(Offset(0, _depth + 5)),
      Paint()
        ..color = const Color(0x66000000)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 10),
    );
    canvas.drawPath(outline.shift(Offset(0, _depth)), Paint()..color = side);
    canvas.drawPath(
      outline,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            shade(Colors.white, .22),
            palette.tagYellow,
            shade(palette.stamp, .08),
          ],
          stops: const [0, .45, 1],
        ).createShader(Offset.zero & size),
    );
    // Friso moldado: um sulco por dentro da borda, com o lado de luz.
    final body = RRect.fromLTRBR(
      7,
      neck + 16,
      size.width - 7,
      size.height - (slim ? 14 : 22),
      const Radius.circular(30),
    );
    final groove = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    canvas.drawRRect(
      body.shift(const Offset(0, 1.5)),
      groove..color = Colors.white.withValues(alpha: .35),
    );
    canvas.drawRRect(body, groove..color = side.withValues(alpha: .55));
    // O botão de metal que prende o brinco na orelha.
    canvas.drawCircle(center, _hole + 9, Paint()..color = side);
    final stud = Rect.fromCircle(center: center, radius: _hole + 5);
    canvas.drawCircle(
      center,
      _hole + 5,
      Paint()
        ..shader = RadialGradient(
          center: const Alignment(-.35, -.4),
          colors: [
            shade(Colors.white, .55),
            palette.tagYellow,
            shade(palette.stamp, .28),
          ],
          stops: const [0, .55, 1],
        ).createShader(stud),
    );
    canvas.drawCircle(
      center,
      _hole * .55,
      Paint()..color = shade(palette.stamp, .7),
    );
    canvas.drawCircle(
      center.translate(-_hole * .15, -_hole * .2),
      _hole * .18,
      Paint()..color = Colors.white.withValues(alpha: .5),
    );
  }

  @override
  bool shouldRepaint(_TagPainter oldDelegate) =>
      oldDelegate.palette != palette || oldDelegate.slim != slim;
}
