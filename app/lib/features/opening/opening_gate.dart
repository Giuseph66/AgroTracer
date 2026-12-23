import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';

/// Cadeias na ordem em que se apresentam, cada uma no seu lugar do hexágono:
/// os seis blocos e, para as duas que sobram, os lados. A posição é em fração
/// da altura do símbolo, contada do centro.
const _chains = <(String, String, Offset)>[
  ('bovinos', 'Bovinos', Offset(0, -.4026)),
  ('bubalinos', 'Bubalinos', Offset(.3486, -.2013)),
  ('caprinos', 'Caprinos', Offset(.3486, .2013)),
  ('ovinos', 'Ovinos', Offset(0, .4026)),
  ('suinos', 'Suínos', Offset(-.3486, .2013)),
  ('peixes', 'Peixes', Offset(-.3486, -.2013)),
  ('aves', 'Aves', Offset(.3486, 0)),
  ('abelhas', 'Abelhas', Offset(-.3486, 0)),
];

/// Abertura do app: a marca aparece, cada cadeia se encaixa no hexágono e o
/// conjunto vem para a frente, revelando a entrada. Enquanto isso o app lê o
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
            builder: (context, _) =>
                _Stage(time: _show.value * 4.2, leaving: _leave.value),
          ),
        ),
    ],
  );
}

/// Um quadro da abertura, a partir do tempo em segundos.
class _Stage extends StatelessWidget {
  const _Stage({required this.time, required this.leaving});

  final double time;
  final double leaving;

  /// Primeiro bicho, intervalo entre eles e duração do voo.
  static const _first = 1.0, _gap = .27, _flight = .55;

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
    final current = [
      for (var i = 0; i < _chains.length; i++)
        if (time >= _first + i * _gap) _chains[i].$2,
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
                    for (var i = 0; i < _chains.length; i++)
                      _head(i, center, mark, size),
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

  /// A cabeça voa de fora da tela até o seu lugar e encaixa com um estalo.
  Widget _head(int i, Offset center, double mark, Size size) {
    final (file, _, spot) = _chains[i];
    final start = _first + i * _gap;
    final t = _span(start, start + _flight);
    if (t == 0) return const SizedBox();
    final side = mark * .235;
    final end = center + spot * mark;
    final from = center + spot / spot.distance * size.longestSide * .62;
    final at = Offset.lerp(from, end, t)!;
    // Estalo do encaixe: passa um pouco do tamanho e volta.
    final pop =
        1 +
        math.sin(_span(start + _flight, start + _flight + .3) * math.pi) * .18;
    return Positioned(
      left: at.dx - side / 2,
      top: at.dy - side / 2,
      width: side,
      height: side,
      child: Transform.scale(
        scale: (1.9 - .9 * t) * pop,
        child: DecoratedBox(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: TaColors.paperInk,
            border: Border.all(color: TaColors.tagYellow, width: 2),
            boxShadow: const [
              BoxShadow(
                color: Color(0x55000000),
                blurRadius: 8,
                offset: Offset(0, 3),
              ),
            ],
          ),
          child: Padding(
            padding: EdgeInsets.all(side * .1),
            child: Image.asset(
              'assets/branding/cadeias/$file.png',
              excludeFromSemantics: true,
            ),
          ),
        ),
      ),
    );
  }
}
