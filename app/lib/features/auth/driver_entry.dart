import 'package:flutter/material.dart';

import '../../core/theme/tokens.dart';
import '../../core/widgets/ta_icons.dart';

/// Porta do motorista na entrada: só o caminhão, sem disputar com o brinco, que
/// é de quem trabalha no curral.
class DriverDoor extends StatelessWidget {
  const DriverDoor({super.key, required this.onPressed});

  static const label = 'Sou motorista';

  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    enabled: onPressed != null,
    label: label,
    excludeSemantics: true,
    onTap: onPressed,
    child: Material(
      type: MaterialType.transparency,
      child: InkWell(
        borderRadius: const BorderRadius.all(TaRadius.rMd),
        onTap: onPressed,
        child: SizedBox(
          width: 64,
          height: 64,
          child: Icon(TaIcons.truck, size: 36, color: TaColors.paperInkSoft),
        ),
      ),
    ),
  );
}

/// O lugar do brinco na entrada do motorista: a placa da estrada, com o
/// caminhão que chega uma vez e para.
class DriverSign extends StatelessWidget {
  const DriverSign({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(TaSpace.md - TaSpace.xs),
    decoration: BoxDecoration(
      color: TaColors.tagYellow,
      borderRadius: const BorderRadius.all(TaRadius.rLg),
      border: Border.all(color: TaColors.stamp, width: 3),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ExcludeSemantics(
          child: SizedBox(
            height: 40,
            child: TweenAnimationBuilder<double>(
              tween: Tween(begin: 0, end: 1),
              duration: MediaQuery.disableAnimationsOf(context)
                  ? Duration.zero
                  : const Duration(milliseconds: 600),
              curve: Curves.easeOutCubic,
              builder: (context, t, _) => CustomPaint(
                painter: _RoadPainter(TaColors.stamp),
                child: Align(
                  alignment: Alignment(-1 + t, -1),
                  child: Icon(TaIcons.truck, size: 36, color: TaColors.stamp),
                ),
              ),
            ),
          ),
        ),
        child,
      ],
    ),
  );
}

/// Faixa tracejada no chão da figura.
class _RoadPainter extends CustomPainter {
  _RoadPainter(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round;
    final y = size.height - 3;
    for (var x = 2.0; x < size.width - 12; x += 26) {
      canvas.drawLine(Offset(x, y), Offset(x + 12, y), paint);
    }
  }

  @override
  bool shouldRepaint(_RoadPainter oldDelegate) => oldDelegate.color != color;
}

/// O código foi aceito: o caminhão atravessa a tela e a viagem aparece por
/// trás. Um toque pula; a tela de baixo já está pronta e não espera.
class TruckCrossing extends StatefulWidget {
  const TruckCrossing({super.key, required this.onDone});

  static const duration = Duration(milliseconds: 850);

  final VoidCallback onDone;

  @override
  State<TruckCrossing> createState() => _TruckCrossingState();
}

class _TruckCrossingState extends State<TruckCrossing>
    with SingleTickerProviderStateMixin {
  late final _motion =
      AnimationController(vsync: this, duration: TruckCrossing.duration)
        ..addStatusListener((status) {
          if (status == AnimationStatus.completed) widget.onDone();
        })
        ..forward();

  late final _drive = CurvedAnimation(
    parent: _motion,
    curve: const Interval(0, .9, curve: Curves.easeInOutSine),
  );
  late final _leave = Tween<double>(
    begin: 1,
    end: 0,
  ).animate(CurvedAnimation(parent: _motion, curve: const Interval(.72, 1)));

  @override
  void dispose() {
    _drive.dispose();
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    const truck = 132.0;
    return ExcludeSemantics(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onDone,
        child: FadeTransition(
          opacity: _leave,
          child: ColoredBox(
            color: TaColors.pasture,
            child: LayoutBuilder(
              builder: (context, box) => Stack(
                children: [
                  Positioned(
                    left: 0,
                    right: 0,
                    top: box.maxHeight / 2 + truck / 2 - 14,
                    height: 8,
                    child: CustomPaint(
                      painter: _RoadPainter(TaColors.paperInkSoft),
                    ),
                  ),
                  AnimatedBuilder(
                    animation: _drive,
                    builder: (context, child) => Positioned(
                      top: (box.maxHeight - truck) / 2,
                      left: -truck + (box.maxWidth + truck) * _drive.value,
                      child: child!,
                    ),
                    child: Icon(
                      TaIcons.truck,
                      size: truck,
                      color: TaColors.tagYellow,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
