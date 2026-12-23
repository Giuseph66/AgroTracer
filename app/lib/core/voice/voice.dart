import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../services.dart';
import '../theme/tokens.dart';

/// Motor de fala. Em teste entra um falso; no aparelho é o do sistema.
abstract class VoiceEngine {
  /// Termina quando a fala acaba ou é cortada. [onPhrase] avisa cada frase no
  /// momento em que ela começa.
  Future<void> speak(String text, {ValueChanged<String>? onPhrase});
  Future<void> stop();
}

/// Uma frase por vez: é assim que se sabe onde a leitura está em qualquer
/// aparelho. O aviso palavra a palavra depende do motor de voz instalado.
@visibleForTesting
List<String> phrasesOf(String text) => [
  // Pergunta emendada com ponto ("Quem é a mãe?.") é uma pergunta só.
  for (final phrase
      in text
          .replaceAll(RegExp(r'(?<=[!?])\.'), '')
          .split(RegExp(r'(?<=[.!?])\s+')))
    if (phrase.trim().isNotEmpty) phrase.trim(),
];

class DeviceVoiceEngine implements VoiceEngine {
  FlutterTts? _tts;
  int _reading = 0;

  Future<FlutterTts> _ready() async {
    final existing = _tts;
    if (existing != null) return existing;
    final tts = FlutterTts();
    await tts.setLanguage('pt-BR');
    // Mais devagar que o normal: curral tem barulho e pressa não ajuda.
    await tts.setSpeechRate(kIsWeb ? 0.9 : 0.45);
    await tts.awaitSpeakCompletion(true);
    return _tts = tts;
  }

  @override
  Future<void> speak(String text, {ValueChanged<String>? onPhrase}) async {
    final reading = ++_reading;
    final tts = await _ready();
    await tts.stop();
    for (final phrase in phrasesOf(text)) {
      if (reading != _reading) return;
      onPhrase?.call(phrase);
      await tts.speak(phrase);
    }
  }

  @override
  Future<void> stop() async {
    _reading++;
    await _tts?.stop();
  }
}

/// Voz do app: lê a pergunta da tela para quem não lê.
///
/// Nunca atrapalha o trabalho: aparelho sem motor de voz, sem português ou no
/// silencioso só fica mudo — nenhuma falha daqui chega à tela.
class Voice extends ChangeNotifier {
  Voice({VoiceEngine? engine, this.autoByDefault = false})
    : _engine = engine ?? DeviceVoiceEngine(),
      _auto = autoByDefault;

  static const storageKey = 'traceagro.voice.read_screens';

  final VoiceEngine _engine;

  /// Desligada até a pessoa ligar: o app só fala quando tocam em "Ouvir".
  final bool autoByDefault;
  bool _auto;

  /// Antes de ler a preferência não se fala: a pessoa pode ter desligado.
  bool _loaded = false;

  /// O que a tela aberta diz. A faixa do alto repete isto em "Ouvir".
  String current = '';

  int _turn = 0;
  bool _disposed = false;

  /// Está falando agora: "Ouvir" vira "Parar".
  bool get speaking => _speaking;
  bool _speaking = false;

  /// A frase que está sendo lida, para a tela destacar onde a voz está.
  String? get phrase => _phrase;
  String? _phrase;

  /// A pessoa pediu para ouvir: a tela pode rolar atrás da leitura. Na fala
  /// automática não rola, para não fugir do dedo.
  bool get asked => _asked;
  bool _asked = false;

  /// O que as telas montadas sabem destacar, uma entrada por destaque.
  final _marks = <String>[];

  /// [text] nulo é o resto da tela: vale quando a frase não está escrita em
  /// nenhum lugar próprio (instrução, resumo dito com outras palavras).
  bool isReading(String? text) {
    final phrase = _phrase;
    if (phrase == null) return false;
    final plain = _plain(phrase);
    return text == null ? !_marks.contains(plain) : plain == _plain(text);
  }

  static String _plain(String text) =>
      text.trim().replaceFirst(RegExp(r'[.!?…]+$'), '').toLowerCase();

  /// Lê cada tela sozinha ao abrir, sem precisar tocar em "Ouvir".
  bool get auto => _auto;

  Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    if (_loaded) return;
    _loaded = true;
    _auto = prefs.getBool(storageKey) ?? autoByDefault;
    if (!_auto) {
      notifyListeners();
    } else if (current.isNotEmpty) {
      unawaited(speak(current));
    }
  }

  Future<void> setAuto(bool value) async {
    _loaded = true;
    if (value == _auto) return;
    _auto = value;
    notifyListeners();
    if (!value) unawaited(stop());
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(storageKey, value);
  }

  /// A tela aberta se apresenta; só fica calada se a pessoa desligou.
  void announce(String text) {
    current = text;
    if (_loaded && _auto) unawaited(speak(text));
  }

  /// Sem [asked] só fala quem ligou a leitura sozinha.
  Future<void> speak(String text, {bool asked = false}) async {
    if (!asked && !_auto) return;
    final turn = ++_turn;
    _asked = asked;
    _mark(speaking: true);
    try {
      await _engine.speak(
        text,
        onPhrase: (phrase) {
          if (turn == _turn) _mark(speaking: true, phrase: phrase);
        },
      );
    } catch (_) {
      // Sem voz no aparelho: a tela continua valendo sozinha.
    }
    if (turn == _turn) _mark(speaking: false);
  }

  void _mark({required bool speaking, String? phrase}) {
    if (_disposed || (speaking == _speaking && phrase == _phrase)) return;
    _speaking = speaking;
    _phrase = phrase;
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  Future<void> stop() async {
    _turn++;
    _mark(speaking: false);
    try {
      await _engine.stop();
    } catch (_) {
      // Idem.
    }
  }
}

/// Destaca [child] enquanto a voz lê [text]. O destaque é desenhado por cima,
/// então nada muda de lugar.
class ReadAloud extends StatefulWidget {
  const ReadAloud({super.key, required String this.text, required this.child});

  /// O conteúdo da tela, quando a frase lida não tem lugar próprio nela.
  const ReadAloud.rest({super.key, required this.child}) : text = null;

  final String? text;
  final Widget child;

  @override
  State<ReadAloud> createState() => _ReadAloudState();
}

class _ReadAloudState extends State<ReadAloud> {
  Voice? _voice;
  bool _on = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // Tela montada sem os serviços (teste isolado) só não destaca.
    final voice = context
        .dependOnInheritedWidgetOfExactType<Services>()
        ?.services
        .voice;
    if (voice == _voice) return;
    _leave(widget.text);
    _voice = voice?..addListener(_follow);
    _enter(widget.text);
  }

  @override
  void didUpdateWidget(ReadAloud oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.text == widget.text) return;
    _voice?._marks.remove(Voice._plain(oldWidget.text ?? ''));
    _enter(widget.text);
    _on = _voice?.isReading(widget.text) ?? false;
  }

  @override
  void dispose() {
    _leave(widget.text);
    super.dispose();
  }

  void _enter(String? text) {
    if (text != null) _voice?._marks.add(Voice._plain(text));
  }

  void _leave(String? text) {
    if (text != null) _voice?._marks.remove(Voice._plain(text));
    _voice?.removeListener(_follow);
  }

  void _follow() {
    final on = _voice!.isReading(widget.text);
    if (on == _on || !mounted) return;
    setState(() => _on = on);
    if (on && _voice!.asked && widget.text != null) {
      Scrollable.ensureVisible(
        context,
        alignment: .3,
        duration: const Duration(milliseconds: 250),
      );
    }
  }

  @override
  Widget build(BuildContext context) => CustomPaint(
    foregroundPainter: _on ? _ReadingMark(TaColors.tagYellow) : null,
    child: widget.child,
  );
}

class _ReadingMark extends CustomPainter {
  _ReadingMark(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final shape = RRect.fromRectAndRadius(
      (Offset.zero & size).inflate(5),
      const Radius.circular(20),
    );
    canvas
      ..drawRRect(shape, Paint()..color = color.withValues(alpha: .22))
      ..drawRRect(
        shape,
        Paint()
          ..color = color
          ..style = PaintingStyle.stroke
          ..strokeWidth = 5,
      );
  }

  @override
  bool shouldRepaint(_ReadingMark old) => old.color != color;
}

/// Botão "Ouvir": sempre no mesmo lugar (alto à direita) nas telas guiadas.
/// Enquanto a voz fala, o mesmo botão é "Parar".
class ListenButton extends StatelessWidget {
  const ListenButton(this.text, {super.key, this.onDark = true});

  /// O que falar; nulo repete o que a tela aberta anunciou.
  final String? text;

  /// Sobre a faixa verde do alto (padrão) ou sobre o fundo da página.
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final voice = Services.of(context).voice;
    return ListenableBuilder(
      listenable: voice,
      builder: (context, _) => _button(voice),
    );
  }

  Widget _button(Voice voice) {
    final speaking = voice.speaking;
    void onTap() => speaking
        ? voice.stop()
        : voice.speak(text ?? voice.current, asked: true);
    final label = speaking ? 'Parar' : 'Ouvir';
    final color = onDark ? TaColors.paperInk : TaColors.ink;
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          borderRadius: const BorderRadius.all(TaRadius.rMd),
          onTap: onTap,
          child: Container(
            constraints: const BoxConstraints(minWidth: 72, minHeight: 64),
            padding: const EdgeInsets.symmetric(horizontal: TaSpace.sm),
            decoration: BoxDecoration(
              borderRadius: const BorderRadius.all(TaRadius.rMd),
              border: Border.all(
                color: onDark ? TaColors.paperInkSoft : TaColors.edge,
                width: 2,
              ),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  speaking ? Icons.volume_off : Icons.volume_up,
                  size: 30,
                  color: color,
                ),
                Text(
                  label,
                  textScaler: TextScaler.noScaling,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: color,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Fala [text] quando a tela abre e quando ele muda, se a pessoa ligou "Ler
/// as telas em voz alta". Não desenha nada além de [child].
class AutoSpeak extends StatefulWidget {
  const AutoSpeak({super.key, required this.text, required this.child});

  final String text;
  final Widget child;

  @override
  State<AutoSpeak> createState() => _AutoSpeakState();
}

class _AutoSpeakState extends State<AutoSpeak> {
  bool _wasVisible = false;
  late Voice _voice;

  /// Saiu da tela: a leitura dela para. Se a tela nova já se apresentou, é
  /// ela que está falando.
  @override
  void dispose() {
    if (_voice.speaking && _voice.current == widget.text) {
      // Fora do desmonte: quem escuta a voz não pode ser refeito agora.
      scheduleMicrotask(_voice.stop);
    }
    super.dispose();
  }

  /// Aba que volta a aparecer fala de novo: [Visibility.of] avisa a troca.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _voice = Services.of(context).voice;
    final visible = Visibility.of(context);
    if (visible && !_wasVisible) _speakSoon();
    _wasVisible = visible;
  }

  @override
  void didUpdateWidget(AutoSpeak oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.text != widget.text) _speakSoon();
  }

  void _speakSoon() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      // Tela coberta por outra (ou aba escondida) não fala por cima.
      if (!mounted || !(ModalRoute.of(context)?.isCurrent ?? true)) return;
      if (!Visibility.of(context)) return;
      Services.of(context).voice.announce(widget.text);
    });
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
