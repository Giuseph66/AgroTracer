import 'package:flutter/material.dart';

import '../../core/theme/tokens.dart';
import '../../core/widgets/cattle_truck.dart';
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
        child: Container(
          width: 64,
          height: 64,
          decoration: BoxDecoration(
            borderRadius: const BorderRadius.all(TaRadius.rMd),
            border: Border.all(color: TaColors.paperInkSoft, width: 2),
          ),
          child: Icon(TaIcons.truck, size: 36, color: TaColors.paperInkSoft),
        ),
      ),
    ),
  );
}

/// O lugar do brinco na entrada do motorista: a placa da estrada, com o
/// boiadeiro que chega e para. Ao voltar ele dá ré; com o código aceito
/// ([leaving]) ele segue até sair da tela.
class DriverSign extends StatefulWidget {
  const DriverSign({super.key, required this.child, this.leaving = false});

  final Widget child;
  final bool leaving;

  /// Quanto o caminhão leva para sair da tela.
  static const departure = Duration(milliseconds: 750);

  @override
  State<DriverSign> createState() => DriverSignState();
}

class DriverSignState extends State<DriverSign> with TickerProviderStateMixin {
  late final _truck = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 800),
    reverseDuration: const Duration(milliseconds: 520),
  );
  late final _go = AnimationController(
    vsync: this,
    duration: DriverSign.departure,
  );
  bool _arrived = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_arrived) return;
    _arrived = true;
    if (MediaQuery.disableAnimationsOf(context)) {
      _truck.value = 1;
    } else {
      _truck.forward();
    }
  }

  @override
  void didUpdateWidget(DriverSign old) {
    super.didUpdateWidget(old);
    if (widget.leaving && !old.leaving) _go.forward();
  }

  /// A ré, antes de a tela virar.
  Future<void> reverseOut() async {
    if (MediaQuery.disableAnimationsOf(context)) return;
    await _truck.reverse().orCancel.catchError((_) {});
  }

  @override
  void dispose() {
    _truck.dispose();
    _go.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Em tela baixa ele encolhe, para o teclado caber inteiro.
    final truck = MediaQuery.sizeOf(context).height < 700 ? 96.0 : 138.0;
    final screen = MediaQuery.sizeOf(context).width;
    return Container(
      padding: const EdgeInsets.all(TaSpace.md - TaSpace.xs),
      decoration: BoxDecoration(
        color: TaColors.tagYellow,
        borderRadius: const BorderRadius.all(TaRadius.rLg),
        border: Border.all(color: TaColors.stamp, width: 3),
      ),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ExcludeSemantics(
            child: SizedBox(
              height: truck / 2 + 6,
              child: AnimatedBuilder(
                animation: Listenable.merge([_truck, _go]),
                builder: (context, _) => LayoutBuilder(
                  builder: (context, box) {
                    final t = Curves.easeOutCubic.transform(_truck.value);
                    final go = Curves.easeInCubic.transform(_go.value);
                    final parked = (box.maxWidth - truck) / 2;
                    // Vem de fora da placa, para no meio e, na saída,
                    // atravessa a borda da tela.
                    final left = -truck + (parked + truck) * t + screen * go;
                    return Stack(
                      clipBehavior: Clip.none,
                      children: [
                        Positioned.fill(
                          child: CustomPaint(
                            painter: _RoadPainter(TaColors.stamp),
                          ),
                        ),
                        Positioned(
                          // Antes de chegar ele fica escondido atrás da borda.
                          left: left,
                          bottom: 2,
                          child: Opacity(
                            opacity: (t * 3).clamp(0, 1).toDouble(),
                            child: CattleTruck(
                              width: truck,
                              travelled: left,
                              cab: TaColors.pasture,
                            ),
                          ),
                        ),
                      ],
                    );
                  },
                ),
              ),
            ),
          ),
          widget.child,
        ],
      ),
    );
  }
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
    final y = size.height - 1;
    for (var x = 2.0; x < size.width - 12; x += 26) {
      canvas.drawLine(Offset(x, y), Offset(x + 12, y), paint);
    }
  }

  @override
  bool shouldRepaint(_RoadPainter oldDelegate) => oldDelegate.color != color;
}

/// Depois de sair da entrada, o boiadeiro faz a rota e a viagem aparece. Um
/// toque pula; a tela de baixo já está pronta e não espera.
class TruckCrossing extends StatefulWidget {
  const TruckCrossing({super.key, required this.onDone});

  static const duration = Duration(milliseconds: 2200);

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

  @override
  void dispose() {
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: widget.onDone,
      child: AnimatedBuilder(
        animation: _motion,
        builder: (context, _) {
          final t = _motion.value;
          return Opacity(
            // Entra rápido por cima da entrada e sai revelando a viagem.
            opacity:
                (t / .12).clamp(0.0, 1.0) * ((1 - t) / .16).clamp(0.0, 1.0),
            child: RouteScene(
              progress: Curves.easeInOutSine.transform(
                ((t - .06) / .78).clamp(0.0, 1.0),
              ),
            ),
          );
        },
      ),
    ),
  );
}
