import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/ui_profile/letter_size.dart';
import '../../core/ui_profile/ui_action.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../home/home_actions.dart';

enum _Page { voice, letter, training, offline, actions }

/// Primeiro uso: aprender fazendo, uma ideia por tela. O treino do brinco não
/// grava nem enfileira nada.
class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({super.key, required this.onDone});

  /// Chamado depois de a tela já ter se marcado como vista.
  final VoidCallback onDone;

  static String _key(String actorId) => 'traceagro.onboarding.done.$actorId';

  static Future<bool> isDone(String actorId) async =>
      (await SharedPreferences.getInstance()).getBool(_key(actorId)) ?? false;

  static Future<void> markDone(String actorId) async {
    await (await SharedPreferences.getInstance()).setBool(_key(actorId), true);
  }

  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  static const _tag = '25';

  int _index = 0;
  bool? _readAloud;
  String _typed = '';
  bool _wrong = false;
  bool _right = false;
  bool _closing = false;
  Voice? _voice;

  _Page get _page => _pages[_index];

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final first = _voice == null;
    _voice = Services.of(context).voice;
    if (first) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _announce();
      });
    }
  }

  @override
  void dispose() {
    unawaited(_voice?.stop());
    super.dispose();
  }

  String get _question => switch (_page) {
    _Page.voice => 'Quer que eu leia as telas?',
    _Page.letter => 'Qual letra é boa?',
    _Page.training => 'Digite o número do brinco',
    _Page.offline => 'Sem internet? Fica guardado.',
    _Page.actions => 'Isto você pode fazer',
  };

  String get _spoken => switch (_page) {
    _Page.voice => '$_question Toque em sim ou em não.',
    _Page.letter => 'Toque na letra que você lê melhor.',
    _Page.training =>
      'Isto é um treino. $_question: ${_tag.split('').join(' ')}.',
    _Page.offline => '$_question Quando a internet voltar, o envio é feito.',
    _Page.actions => [
      _question,
      for (final a in _allowed()) a.shortLabel,
      'Toque em começar.',
    ].join('. '),
  };

  /// A primeira tela fala sempre: quem não lê precisa ouvir a pergunta antes
  /// de poder responder se quer voz.
  void _announce() {
    if (_page == _Page.voice || _voice!.auto) unawaited(_voice!.speak(_spoken));
  }

  List<UiAction> _allowed() {
    final auth = Services.of(context).auth;
    if (auth.onlyDrives) {
      return [if (driverTripAction.access.allows(auth)) driverTripAction];
    }
    return homeActionsFor(
      homeActionCatalog,
      UiProfileScope.profileOf(context),
      auth,
    ).where((a) => a.id != 'pending').toList();
  }

  /// Treino do brinco não faz parte do trabalho de quem só dirige.
  List<_Page> get _pages => [
    for (final page in _Page.values)
      if (page != _Page.training || !Services.of(context).auth.onlyDrives) page,
  ];

  void _go(int index) {
    unawaited(_voice!.stop());
    setState(() => _index = index);
    _announce();
  }

  Future<void> _finish() async {
    if (_closing) return;
    _closing = true;
    final actorId = Services.of(context).auth.identity.actorId;
    await OnboardingScreen.markDone(actorId);
    if (mounted) widget.onDone();
  }

  Future<void> _answer(bool yes) async {
    setState(() => _readAloud = yes);
    await _voice!.setAuto(yes);
    if (yes) {
      await _voice!.speak('Pronto. Eu leio as telas para você.');
    } else {
      await _voice!.stop();
    }
  }

  void _type(String value) {
    if (_right) return;
    final complete = value.length >= _tag.length;
    setState(() {
      _right = complete && value == _tag;
      _wrong = complete ? !_right : _wrong && value.isEmpty;
      _typed = complete && !_right ? '' : value;
    });
    if (complete && _voice!.auto) {
      unawaited(
        _voice!.speak(
          _right
              ? 'Muito bem! Você acertou.'
              : 'Quase. Aperte ${_tag.split('').join(', depois ')}.',
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final last = _index == _pages.length - 1;
    final blocked = switch (_page) {
      _Page.voice when _readAloud == null => 'Toque em Sim ou Não',
      _ => null,
    };

    // No treino a pergunta já diz o que falta, e a altura é do teclado.
    final waiting = blocked != null || (_page == _Page.training && !_right);

    return PopScope(
      canPop: _index == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _go(_index - 1);
      },
      child: Scaffold(
        appBar: guidedAppBar(
          context,
          title: _page == _Page.training ? 'TREINO' : 'Aprender',
          speech: _spoken,
          onBack: _index == 0 ? null : () => _go(_index - 1),
        ),
        body: SafeArea(
          top: false,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: ListView(
                  key: ValueKey('onboarding-${_page.name}'),
                  padding: const EdgeInsets.all(TaSpace.md),
                  children: [
                    GuidedWidth(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          // A ajuda toma o lugar da pergunta: uma linha a
                          // mais empurraria as teclas no meio do toque.
                          Text(
                            _wrong
                                ? 'Quase! Aperte '
                                      '${_tag.split('').join(', depois ')}.'
                                : _question,
                            key: _wrong
                                ? const ValueKey('onboarding-wrong')
                                : null,
                            textAlign: TextAlign.center,
                            style: t.displayMedium!.copyWith(
                              fontSize: 30,
                              color: _wrong ? TaColors.clay : null,
                            ),
                          ),
                          const SizedBox(height: TaSpace.md),
                          ...switch (_page) {
                            _Page.voice => _voicePage(),
                            _Page.letter => const [LetterSizePicker()],
                            _Page.training => _trainingPage(),
                            _Page.offline => _offlinePage(),
                            _Page.actions => _actionsPage(),
                          },
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              GuidedFooter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (blocked != null) ...[
                      Text(
                        blocked,
                        textAlign: TextAlign.center,
                        style: t.bodyMedium!.copyWith(
                          color: TaColors.inkSoft,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: TaSpace.sm),
                    ],
                    Row(
                      children: [
                        Expanded(
                          child: GuidedFootButton(
                            key: const ValueKey('onboarding-skip'),
                            icon: Icons.skip_next,
                            label: 'Pular',
                            onPressed: _finish,
                          ),
                        ),
                        const SizedBox(width: TaSpace.md),
                        Expanded(
                          flex: 2,
                          child: FilledButton.icon(
                            key: const ValueKey('onboarding-next'),
                            style: FilledButton.styleFrom(
                              minimumSize: const Size(0, 88),
                            ),
                            onPressed: waiting
                                ? null
                                : (last ? _finish : () => _go(_index + 1)),
                            icon: Icon(
                              last ? Icons.check : Icons.arrow_forward,
                            ),
                            label: Text(last ? 'Começar' : 'Próximo'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _voicePage() => [
    EqualHeightGrid(
      columnsFor: (_) => 2,
      children: [
        GuidedPicture(
          key: const ValueKey('onboarding-voice-yes'),
          icon: Icons.volume_up,
          label: 'Sim',
          selected: _readAloud == true,
          onTap: () => _answer(true),
        ),
        GuidedPicture(
          key: const ValueKey('onboarding-voice-no'),
          icon: Icons.volume_off,
          label: 'Não',
          selected: _readAloud == false,
          onTap: () => _answer(false),
        ),
      ],
    ),
  ];

  List<Widget> _trainingPage() {
    final t = Theme.of(context).textTheme;
    return [
      GuidedSplit(
        lead: [
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              // O brinco tem tamanho fixo: letra do sistema ampliada o estouraria.
              MediaQuery.withNoTextScaling(
                child: EarTag(
                  number: _tag,
                  size: MediaQuery.sizeOf(context).height >= 850
                      ? EarTagSize.large
                      : EarTagSize.medium,
                ),
              ),
              const SizedBox(width: TaSpace.md),
              Expanded(
                child: _right
                    ? Semantics(
                        label: 'Acertou',
                        child: Column(
                          key: const ValueKey('onboarding-right'),
                          children: [
                            Icon(
                              Icons.check_circle,
                              size: 96,
                              color: TaColors.sage,
                            ),
                            Text(
                              'Muito bem!',
                              textAlign: TextAlign.center,
                              style: t.titleLarge,
                            ),
                          ],
                        ),
                      )
                    : NumberDisplay(value: _typed),
              ),
            ],
          ),
          const SizedBox(height: TaSpace.md),
        ],
        body: [
          if (_right)
            Icon(TaIcons.cow, size: 140, color: TaColors.ink)
          else
            NumberPad(value: _typed, onChanged: _type, maxLength: _tag.length),
        ],
      ),
    ];
  }

  List<Widget> _offlinePage() => [
    const SizedBox(height: TaSpace.lg),
    Semantics(
      label: 'O celular guarda e depois envia',
      child: FittedBox(
        fit: BoxFit.scaleDown,
        child: Row(
          children: [
            Icon(Icons.install_mobile, size: 140, color: TaColors.tagYellow),
            Icon(Icons.arrow_forward, size: 64, color: TaColors.inkSoft),
            Icon(Icons.cloud_done, size: 140, color: TaColors.sage),
          ],
        ),
      ),
    ),
  ];

  List<Widget> _actionsPage() {
    final t = Theme.of(context).textTheme;
    final actions = _allowed();
    if (actions.isEmpty) {
      return [
        Icon(Icons.lock_outline, size: 120, color: TaColors.inkSoft),
        Text(
          'Peça acesso na fazenda.',
          textAlign: TextAlign.center,
          style: t.titleLarge,
        ),
      ];
    }
    return [
      EqualHeightGrid(
        columnsFor: (width) => width >= 600 ? 3 : 2,
        children: [
          for (final action in actions)
            Container(
              key: ValueKey('onboarding-action-${action.id}'),
              padding: const EdgeInsets.all(TaSpace.sm),
              decoration: BoxDecoration(
                color: TaColors.paper,
                borderRadius: const BorderRadius.all(TaRadius.rLg),
                border: Border.all(color: TaColors.edge, width: 2),
              ),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(action.icon, size: 72, color: TaColors.ink),
                  Text(
                    action.shortLabel,
                    textAlign: TextAlign.center,
                    style: t.titleMedium,
                  ),
                ],
              ),
            ),
        ],
      ),
    ];
  }
}
