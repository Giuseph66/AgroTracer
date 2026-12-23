import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/cattle_truck.dart';

/// As seis cadeias, cada uma no seu bloco do hexágono, a partir do alto e no
/// sentido do relógio. A posição é em fração da altura do símbolo, do centro.
const _chains = <(String, String, Offset)>[
  ('bovinos', 'Bovinos', Offset(0, -.4026)),
  ('caprinos', 'Caprinos', Offset(.3486, -.2013)),
  ('ovinos', 'Ovinos', Offset(.3486, .2013)),
  ('suinos', 'Suínos', Offset(0, .4026)),
  ('aves', 'Aves', Offset(-.3486, .2013)),
  ('peixes', 'Peixes', Offset(-.3486, -.2013)),
];

/// Abertura do app: a marca aparece, uma luz percorre o hexágono e cada bloco
/// vira uma cadeia; o conjunto vem para a frente, revelando a entrada. Para
/// quem já entrou como motorista, é o boiadeiro que passa e faz a rota. Enquanto isso o app lê o
/// que precisa e prepara as figuras da primeira tela.
///
/// Toca uma vez por partida. Um toque pula; com as animações desligadas não há
/// espetáculo, só a marca até o app ficar pronto.
class OpeningGate extends StatefulWidget {
  const OpeningGate({super.key, required this.child});

  final Widget child;

  static const duration = Duration(milliseconds: 4200);

  @override
  State<OpeningGate> createState() => _OpeningGateState();
}

class _OpeningGateState extends State<OpeningGate>
    with TickerProviderStateMixin {
  late final _show = AnimationController(
    vsync: this,
    duration: OpeningGate.duration,
  );
  late final _leave = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 650),
  );

  bool _started = false;
  bool _ready = false;
  bool _done = false;
  bool _gone = false;

  @override
  void initState() {
    super.initState();
    _show.addStatusListener((status) {
      if (status == AnimationStatus.completed) _finish();
    });
    _leave.addStatusListener((status) {
      if (status == AnimationStatus.completed) setState(() => _gone = true);
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    final auth = Services.of(context).auth;
    auth.addListener(_followAuth);
    _followAuth();
    unawaited(_preload());
    if (MediaQuery.disableAnimationsOf(context)) {
      _show.value = 1;
      _done = true;
    } else {
      unawaited(_show.forward().orCancel.catchError((_) {}));
    }
  }

  /// As figuras da entrada vão para a memória antes de ela aparecer, para não
  /// surgirem aos pedaços.
  Future<void> _preload() async {
    final images = [
      for (final name in ['simbolo', 'nome', 'rebanho'])
        'assets/branding/$name.png',
      for (final (file, _, _) in _chains) 'assets/branding/cadeias/$file.png',
    ];
    await Future.wait([
      for (final image in images)
        precacheImage(AssetImage(image), context, onError: (_, _) {}),
    ]);
  }

  void _followAuth() {
    final auth = Services.of(context).auth;
    if (!auth.initialized || _ready) return;
    _ready = true;
    if (mounted) setState(() {});
    _finish();
  }

  /// Só sai quando o espetáculo acabou e há o que mostrar por trás.
  void _finish() {
    if (_show.isCompleted) _done = true;
    if (!_done || !_ready || _gone || _leave.isAnimating) return;
    if (MediaQuery.disableAnimationsOf(context)) {
      setState(() => _gone = true);
    } else {
      unawaited(_leave.forward().orCancel.catchError((_) {}));
    }
  }

  void _skip() {
    _done = true;
    _show.value = 1;
    _finish();
  }

  @override
  void dispose() {
    if (_started) Services.of(context).auth.removeListener(_followAuth);
    _show.dispose();
    _leave.dispose();
    super.dispose();
  }

  @override
  void deactivate() {
    // `Services.of` não vale em dispose.
    if (_started) {
      Services.of(context).auth.removeListener(_followAuth);
      _started = false;
    }
    super.deactivate();
  }

  @override
  Widget build(BuildContext context) => Stack(
    fit: StackFit.expand,
    children: [
      // A tela de baixo só nasce quando há o que mostrar: assim a voz dela
      // não fala por cima da abertura.
      if (_ready && (_done || _gone)) widget.child else const SizedBox(),
      if (!_gone)
        GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: _skip,
          child: AnimatedBuilder(
            animation: Listenable.merge([_show, _leave]),
            builder: (context, _) {
              final auth = Services.of(context).auth;
              return _Stage(
                time: _show.value * 4.2,
                leaving: _leave.value,
                driver: auth.isAuthenticated && auth.onlyDrives,
              );
            },
          ),
        ),
    ],
  );
}

/// Um quadro da abertura, a partir do tempo em segundos.
class _Stage extends StatelessWidget {
  const _Stage({
    required this.time,
    required this.leaving,
    required this.driver,
  });

  final bool driver;

  final double time;
  final double leaving;

  /// Quando a luz chega ao primeiro bloco, o passo até o próximo e quanto o
  /// bloco leva para virar.
  static const _first = 1.0, _gap = .34, _flip = .36;

  double _span(double from, double to, [Curve curve = Curves.easeOutCubic]) =>
      curve.transform(((time - from) / (to - from)).clamp(0.0, 1.0));

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final mark = math.min(math.min(size.width * .68, size.height * .34), 340.0);
    final center = Offset(size.width / 2, size.height * .4);
    final away = Curves.easeInCubic.transform(leaving);
    final arriving = _span(0, .8, Curves.easeOutBack);
    final gold = Color.lerp(TaColors.tagYellow, TaColors.paperInk, .35)!;
    final current = driver
        ? (time >= _first ? 'Transporte' : null)
        : [
            for (var i = 0; i < _chains.length; i++)
              if (time >= _first + i * _gap + _flip / 2) _chains[i].$2,
          ].lastOrNull;

    return Opacity(
      opacity: 1 - Curves.easeInQuad.transform(leaving),
      child: ColoredBox(
        color: TaColors.pastureDeep,
        child: Stack(
          children: [
            // O clarão atrás da marca, que cresce junto com ela.
            Positioned.fromRect(
              rect: Rect.fromCircle(center: center, radius: mark * 1.15),
              child: Opacity(
                opacity: _span(0, 1.1),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: RadialGradient(
                      colors: [
                        Color.lerp(gold, TaColors.paperInk, .55)!,
                        gold.withValues(alpha: .72),
                        gold.withValues(alpha: 0),
                      ],
                      stops: const [0, .6, 1],
                    ),
                  ),
                ),
              ),
            ),
            // Marca e cadeias vêm juntas para a frente na saída.
            Positioned.fill(
              child: Transform.scale(
                scale: 1 + away * 5,
                alignment: Alignment(
                  0,
                  center.dy / math.max(size.height, 1) * 2 - 1,
                ),
                child: Stack(
                  children: [
                    Positioned.fromRect(
                      rect: Rect.fromCenter(
                        center: center,
                        width: mark,
                        height: mark,
                      ),
                      child: Transform.scale(
                        scale: .4 + .6 * arriving,
                        child: Transform.rotate(
                          angle: (1 - arriving) * -.6,
                          child: Opacity(
                            opacity: _span(0, .5),
                            child: Image.asset(
                              'assets/branding/simbolo.png',
                              excludeFromSemantics: true,
                            ),
                          ),
                        ),
                      ),
                    ),
                    if (!driver) ...[
                      Positioned.fill(
                        child: CustomPaint(
                          painter: _ChainLight(
                            center: center,
                            mark: mark,
                            reach: (time - _first) / _gap,
                            color: TaColors.tagYellow,
                          ),
                        ),
                      ),
                      for (var i = 0; i < _chains.length; i++)
                        _node(i, center, mark),
                    ],
                  ],
                ),
              ),
            ),
            Positioned(
              left: TaSpace.lg,
              right: TaSpace.lg,
              top: center.dy + mark * .62,
              child: Column(
                children: [
                  _rise(
                    .45,
                    Image.asset(
                      'assets/branding/nome.png',
                      width: math.min(size.width * .72, 360),
                      color: TaColors.paperInk,
                      semanticLabel: 'Soberano',
                    ),
                  ),
                  const SizedBox(height: TaSpace.md),
                  _rise(
                    .65,
                    Text(
                      'TECNOLOGIA EM OBSERVABILIDADE\nE RASTREAMENTO ANIMAL',
                      textAlign: TextAlign.center,
                      textScaler: TextScaler.noScaling,
                      style: GoogleFonts.archivo(
                        color: TaColors.paperInkSoft,
                        fontSize: 12,
                        height: 1.6,
                        letterSpacing: 1.6,
                        fontWeight: FontWeight.w700,
                        decoration: TextDecoration.none,
                      ),
                    ),
                  ),
                  const SizedBox(height: TaSpace.lg),
                  SizedBox(
                    height: 32,
                    child: AnimatedSwitcher(
                      duration: const Duration(milliseconds: 180),
                      child: Text(
                        current ?? '',
                        key: ValueKey(current),
                        textScaler: TextScaler.noScaling,
                        style: GoogleFonts.archivoBlack(
                          color: gold,
                          fontSize: 22,
                          decoration: TextDecoration.none,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            // O boiadeiro passa por cima da marca e depois faz a rota.
            if (driver && time > .9 && time < 2.6)
              Positioned(
                left:
                    -size.width +
                    size.width * 2 * _span(.9, 2.6, Curves.easeInOutSine),
                top: center.dy - size.width * .2,
                child: CattleTruck(
                  width: size.width * .86,
                  travelled: size.width * 2 * _span(.9, 2.6),
                ),
              ),
            if (driver && time > 2.4)
              Positioned.fill(
                child: Opacity(
                  opacity: _span(2.4, 2.75),
                  child: RouteScene(
                    progress: _span(2.55, 4.15, Curves.easeInOutSine),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _rise(double from, Widget child) {
    final t = _span(from, from + .6);
    return Opacity(
      opacity: t,
      child: Transform.translate(offset: Offset(0, 24 * (1 - t)), child: child),
    );
  }

  /// O bloco gira sobre si e volta como a cadeia, com um anel que se abre.
  Widget _node(int i, Offset center, double mark) {
    final (file, _, spot) = _chains[i];
    final start = _first + i * _gap;
    final t = _span(start, start + _flip, Curves.easeInOut);
    if (t < .5) return const SizedBox();
    final ring = _span(start + _flip / 2, start + _flip * 2);
    // Do tamanho do bloco, um pouco maior para a cabeça aparecer.
    final radius = mark * .132;
    final at = center + spot * mark;
    return Positioned(
      left: at.dx - radius * 1.8,
      top: at.dy - radius * 1.8,
      width: radius * 3.6,
      height: radius * 3.6,
      child: Stack(
        alignment: Alignment.center,
        children: [
          if (ring < 1)
            CustomPaint(
              size: Size.square(radius * 2 * (1 + ring * .8)),
              painter: _Hexagon(
                edge: TaColors.tagYellow.withValues(alpha: 1 - ring),
              ),
            ),
          Transform.scale(
            scaleX: -math.cos(t * math.pi),
            child: CustomPaint(
              size: Size.square(radius * 2),
              painter: _Hexagon(
                edge: TaColors.tagYellow,
                fill: TaColors.pasture,
              ),
              child: SizedBox.square(
                dimension: radius * 2,
                child: Padding(
                  padding: EdgeInsets.all(radius * .34),
                  child: Image.asset(
                    'assets/branding/cadeias/$file.png',
                    color: TaColors.paperInk,
                    excludeFromSemantics: true,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Hexágono de ponta para cima, como os blocos da marca.
class _Hexagon extends CustomPainter {
  _Hexagon({required this.edge, this.fill});

  final Color edge;
  final Color? fill;

  @override
  void paint(Canvas canvas, Size size) {
    final r = size.shortestSide / 2;
    final path = Path();
    for (var i = 0; i < 6; i++) {
      final p =
          size.center(Offset.zero) +
          Offset(math.sin(i * math.pi / 3), -math.cos(i * math.pi / 3)) * r;
      i == 0 ? path.moveTo(p.dx, p.dy) : path.lineTo(p.dx, p.dy);
    }
    path.close();
    if (fill != null) canvas.drawPath(path, Paint()..color = fill!);
    canvas.drawPath(
      path,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeJoin = StrokeJoin.round
        ..strokeWidth = 2.5
        ..color = edge,
    );
  }

  @override
  bool shouldRepaint(_Hexagon old) => old.edge != edge || old.fill != fill;
}

/// A luz que corre pelas arestas, de bloco em bloco, até fechar a corrente.
class _ChainLight extends CustomPainter {
  _ChainLight({
    required this.center,
    required this.mark,
    required this.reach,
    required this.color,
  });

  final Offset center;
  final double mark;

  /// Quantas arestas a luz já andou.
  final double reach;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    if (reach <= 0) return;
    Offset node(int i) => center + _chains[i % _chains.length].$3 * mark;
    final path = Path()..moveTo(node(0).dx, node(0).dy);
    var head = node(0);
    for (var i = 0; i < _chains.length && i < reach; i++) {
      head = Offset.lerp(node(i), node(i + 1), math.min(1, reach - i))!;
      path.lineTo(head.dx, head.dy);
    }
    Paint line(double width, double alpha) => Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = width
      ..color = color.withValues(alpha: alpha);
    canvas.drawPath(path, line(mark * .05, .28));
    canvas.drawPath(path, line(mark * .017, 1));
    if (reach < _chains.length) {
      canvas.drawCircle(
        head,
        mark * .03,
        Paint()
          ..color = color
          ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 6),
      );
      canvas.drawCircle(head, mark * .013, Paint()..color = TaColors.paperInk);
    }
  }

  @override
  bool shouldRepaint(_ChainLight old) => old.reach != reach;
}
