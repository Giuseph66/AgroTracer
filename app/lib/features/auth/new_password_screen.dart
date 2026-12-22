import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/auth/auth_session.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/guided.dart';
import 'login_widgets.dart';

enum _Step { current, next, again }

/// Quem entrou com a senha que outra pessoa criou faz a sua antes de seguir,
/// como no site. Uma pergunta por tela; o que está na fila fica guardado.
///
/// Com [voluntary], é a troca pedida no perfil: sempre pergunta a senha atual,
/// volta para o perfil em vez de sair e confirma quando dá certo.
class NewPasswordScreen extends StatefulWidget {
  const NewPasswordScreen({super.key, this.voluntary = false});

  final bool voluntary;

  @override
  State<NewPasswordScreen> createState() => _NewPasswordScreenState();
}

class _NewPasswordScreenState extends State<NewPasswordScreen> {
  /// Mesma regra da API.
  static const _min = 8;
  static const _max = 200;

  final _current = TextEditingController();
  final _next = TextEditingController();
  final _again = TextEditingController();
  late final String? _known = widget.voluntary
      ? null
      : Services.of(context).auth.provisionalPassword;
  late final List<_Step> _steps = [
    if (_known == null) _Step.current,
    _Step.next,
    _Step.again,
  ];
  int _index = 0;
  bool _show = false;
  bool _sending = false;
  LoginFailure? _problem;

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    _again.dispose();
    super.dispose();
  }

  String get _sameAsBefore => widget.voluntary
      ? 'Faça uma senha diferente da de agora.'
      : 'Faça uma senha diferente da que você recebeu.';

  /// A senha recebida: a digitada, se a tela precisou perguntar; senão a da
  /// memória.
  String get _received =>
      _steps.contains(_Step.current) ? _current.text : _known ?? '';

  void _go(int index, [LoginFailure? problem]) => setState(() {
    _index = index;
    _problem = problem;
    _show = false;
  });

  void _say(IconData icon, String message) =>
      setState(() => _problem = LoginFailure(icon, message));

  Future<void> _advance() async {
    if (_sending) return;
    switch (_steps[_index]) {
      case _Step.current:
        if (_current.text.isEmpty) {
          return _say(
            Icons.key_outlined,
            widget.voluntary
                ? 'Digite a senha de agora.'
                : 'Digite a senha que você recebeu.',
          );
        }
      case _Step.next:
        if (_next.text.length < _min) {
          return _say(
            Icons.error_outline,
            'A senha precisa de pelo menos 8 letras ou números.',
          );
        }
        if (_next.text == _received) {
          return _say(Icons.error_outline, _sameAsBefore);
        }
      case _Step.again:
        if (_again.text != _next.text) {
          return _say(
            Icons.error_outline,
            'As duas senhas estão diferentes. Digite de novo.',
          );
        }
        return _save();
    }
    _go(_index + 1);
  }

  Future<void> _save() async {
    setState(() {
      _sending = true;
      _problem = null;
    });
    final services = Services.of(context);
    // A troca pedida no perfil não reabre a fazenda nem a fila: já estão
    // abertas. A obrigatória só abre depois de trocar.
    final problem = widget.voluntary
        ? await services.auth.changePassword(_received, _next.text)
        : await services.changePassword(_received, _next.text);
    // Dando certo na troca obrigatória, o AuthGate já trocou a tela.
    if (!mounted) return;
    setState(() => _sending = false);
    switch (problem) {
      case null:
        if (widget.voluntary) _done();
        return;
      case PasswordProblem.offline:
        _say(
          Icons.wifi_off,
          widget.voluntary
              ? 'Precisa de internet para trocar a senha. Ligue e toque de novo.'
              : 'Precisa de internet para criar a senha. Ligue e toque de novo.',
        );
      case PasswordProblem.wrongCurrent:
        // A guardada na memória não serve mais: passa a perguntar.
        if (!_steps.contains(_Step.current)) _steps.insert(0, _Step.current);
        _current.clear();
        _go(
          0,
          LoginFailure(
            Icons.error_outline,
            widget.voluntary
                ? 'A senha de agora não confere.'
                : 'A senha que você recebeu não confere.',
          ),
        );
      case PasswordProblem.samePassword:
        _go(
          _steps.indexOf(_Step.next),
          LoginFailure(Icons.error_outline, _sameAsBefore),
        );
      case PasswordProblem.tooManyTries:
        _say(Icons.hourglass_top, 'Muitas tentativas. Espere um pouco.');
      case PasswordProblem.suspended:
        _say(
          Icons.pause_circle_outline,
          'O acesso da fazenda está parado. Fale com quem cuida da fazenda.',
        );
      case PasswordProblem.ended:
        _say(
          Icons.logout,
          widget.voluntary
              ? 'A entrada deste celular venceu. Saia e entre de novo.'
              : 'Toque em Sair e entre com a senha nova. Se não der, use a '
                    'que você recebeu.',
        );
      case PasswordProblem.service:
        _say(Icons.hourglass_top, 'Não deu agora. Tente daqui a pouco.');
    }
  }

  void _done() => Navigator.of(context).pushReplacement(
    MaterialPageRoute<void>(
      builder: (context) => GuidedDoneScreen(
        title: 'Senha trocada',
        message: 'Da próxima vez, entre com a senha nova.',
        waitsToSend: false,
        againLabel: 'Voltar ao perfil',
        againIcon: Icons.arrow_back,
        onAgain: () => Navigator.of(context).pop(),
      ),
    ),
  );

  /// A senha que está na memória só vale enquanto o app está aberto; sair
  /// apaga a entrada, nunca os registros guardados.
  Future<void> _leave() => Services.of(context).logout();

  @override
  Widget build(BuildContext context) {
    final step = _steps[_index.clamp(0, _steps.length - 1)];
    final (question, hint, controller) = switch (step) {
      _Step.current => (
        widget.voluntary ? 'Sua senha de agora' : 'Senha que você recebeu',
        widget.voluntary
            ? 'Para trocar, precisa de internet.'
            : 'Para criar a sua, precisa de internet.',
        _current,
      ),
      _Step.next => (
        widget.voluntary ? 'Crie a senha nova' : 'Crie a sua senha',
        'Pelo menos 8 letras ou números. Precisa de internet.',
        _next,
      ),
      _Step.again => (
        'Digite de novo',
        'A mesma senha que você criou.',
        _again,
      ),
    };
    final last = step == _Step.again;
    final first = _index == 0;
    final problem = _problem;

    final leaves = first && !widget.voluntary;
    return PopScope(
      canPop: first && !_sending,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !first) _go(_index - 1);
      },
      child: GuidedPage(
        title: widget.voluntary ? 'Trocar senha' : 'Sua senha',
        question: question,
        hint: hint,
        speech: [question, hint, ?problem?.message].join('. '),
        onBack: first ? null : () => _go(_index - 1),
        footer: Row(
          children: [
            Expanded(
              child: GuidedFootButton(
                key: ValueKey(leaves ? 'password-leave' : 'password-back'),
                icon: leaves ? Icons.logout : Icons.arrow_back,
                label: leaves ? 'Sair' : 'Voltar',
                onPressed: leaves
                    ? _leave
                    : first
                    ? () => Navigator.of(context).maybePop()
                    : () => _go(_index - 1),
              ),
            ),
            const SizedBox(width: TaSpace.md),
            Expanded(
              flex: 2,
              child: FilledButton.icon(
                key: const ValueKey('password-next'),
                style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
                onPressed: _sending ? null : _advance,
                icon: Icon(last ? Icons.check : Icons.arrow_forward),
                label: Text(switch ((_sending, last, widget.voluntary)) {
                  (true, _, false) => 'Criando…',
                  (true, _, true) => 'Trocando…',
                  (false, false, _) => 'Próximo',
                  (false, true, false) => 'Criar senha',
                  (false, true, true) => 'Trocar senha',
                }),
              ),
            ),
          ],
        ),
        children: [
          Icon(Icons.key_outlined, size: 96, color: TaColors.ink),
          const SizedBox(height: TaSpace.md),
          TextField(
            key: ValueKey('password-field-${step.name}'),
            controller: controller,
            obscureText: !_show,
            autocorrect: false,
            enableSuggestions: false,
            textInputAction: last ? TextInputAction.done : TextInputAction.next,
            inputFormatters: [LengthLimitingTextInputFormatter(_max)],
            style: Theme.of(context).textTheme.headlineMedium,
            onSubmitted: (_) => _advance(),
            decoration: InputDecoration(
              filled: true,
              fillColor: TaColors.paper,
              border: const OutlineInputBorder(),
              suffixIcon: IconButton(
                key: const ValueKey('password-show'),
                tooltip: _show ? 'Ocultar senha' : 'Mostrar senha',
                iconSize: 32,
                onPressed: () => setState(() => _show = !_show),
                icon: Icon(
                  _show
                      ? Icons.visibility_off_outlined
                      : Icons.visibility_outlined,
                ),
              ),
            ),
          ),
          if (problem != null) ...[
            const SizedBox(height: TaSpace.md),
            LoginNotice(icon: problem.icon, message: problem.message),
          ],
        ],
      ),
    );
  }
}
