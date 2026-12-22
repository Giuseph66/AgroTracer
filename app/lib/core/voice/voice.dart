import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../services.dart';
import '../theme/tokens.dart';

/// Motor de fala. Em teste entra um falso; no aparelho é o do sistema.
abstract class VoiceEngine {
  Future<void> speak(String text);
  Future<void> stop();
}

class DeviceVoiceEngine implements VoiceEngine {
  FlutterTts? _tts;

  Future<FlutterTts> _ready() async {
    final existing = _tts;
    if (existing != null) return existing;
    final tts = FlutterTts();
    await tts.setLanguage('pt-BR');
    // Mais devagar que o normal: curral tem barulho e pressa não ajuda.
    await tts.setSpeechRate(kIsWeb ? 0.9 : 0.45);
    return _tts = tts;
  }

  @override
  Future<void> speak(String text) async {
    final tts = await _ready();
    await tts.stop();
    await tts.speak(text);
  }

  @override
  Future<void> stop() async => _tts?.stop();
}

/// Voz do app: lê a pergunta da tela para quem não lê.
///
/// Nunca atrapalha o trabalho: aparelho sem motor de voz, sem português ou no
/// silencioso só fica mudo — nenhuma falha daqui chega à tela.
class Voice extends ChangeNotifier {
  Voice({VoiceEngine? engine}) : _engine = engine ?? DeviceVoiceEngine();

  static const storageKey = 'traceagro.voice.auto';

  final VoiceEngine _engine;

  /// Ligada até a pessoa dizer que não quer: quem não lê também não leria o
  /// convite para ligar.
  bool _auto = true;

  /// Antes de ler a preferência não se fala: a pessoa pode ter desligado.
  bool _loaded = false;

  /// O que a tela aberta diz. A faixa do alto repete isto em "Ouvir".
  String current = '';

  /// Lê cada tela sozinha ao abrir, sem precisar tocar em "Ouvir".
  bool get auto => _auto;

  Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    if (_loaded) return;
    _loaded = true;
    _auto = prefs.getBool(storageKey) ?? true;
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

  Future<void> speak(String text) async {
    try {
      await _engine.speak(text);
    } catch (_) {
      // Sem voz no aparelho: a tela continua valendo sozinha.
    }
  }

  Future<void> stop() async {
    try {
      await _engine.stop();
    } catch (_) {
      // Idem.
    }
  }
}

/// Botão "Ouvir": sempre no mesmo lugar (alto à direita) nas telas guiadas.
class ListenButton extends StatelessWidget {
  const ListenButton(this.text, {super.key, this.onDark = true});

  /// O que falar; nulo repete o que a tela aberta anunciou.
  final String? text;

  /// Sobre a faixa verde do alto (padrão) ou sobre o fundo da página.
  final bool onDark;

  void _listen(BuildContext context) {
    final voice = Services.of(context).voice;
    voice.speak(text ?? voice.current);
  }

  @override
  Widget build(BuildContext context) {
    final color = onDark ? TaColors.paperInk : TaColors.ink;
    return Semantics(
      button: true,
      label: 'Ouvir',
      excludeSemantics: true,
      onTap: () => _listen(context),
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          borderRadius: const BorderRadius.all(TaRadius.rMd),
          onTap: () => _listen(context),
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
                Icon(Icons.volume_up, size: 30, color: color),
                Text(
                  'Ouvir',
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

  /// Aba que volta a aparecer fala de novo: [Visibility.of] avisa a troca.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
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
