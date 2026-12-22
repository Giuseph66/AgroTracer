import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/auth/auth_session.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../auth/login_widgets.dart';
import 'profile_problem.dart';
import 'profile_words.dart';

/// A pessoa escreve o nome de novo: nada vem preenchido (AGENTS §2.7).
class EditNameScreen extends StatefulWidget {
  const EditNameScreen({super.key});

  @override
  State<EditNameScreen> createState() => _EditNameScreenState();
}

class _EditNameScreenState extends State<EditNameScreen> {
  final _name = TextEditingController();

  /// Mesmas medidas da API.
  static const _min = 2;
  static const _max = 120;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final current = Services.of(context).auth.identity.actorName;
    return _EditPage(
      title: 'Nome',
      question: 'Qual é o seu nome?',
      hint: current.isEmpty ? null : 'Hoje está: $current',
      saveLabel: 'Guardar nome',
      doneTitle: 'Nome guardado',
      doneMessage: () => _name.text.trim(),
      check: () =>
          _name.text.trim().length < _min ? 'Escreva o seu nome.' : null,
      save: () => Services.of(context).updateProfile(name: _name.text.trim()),
      children: (submit, notice) => [
        // O recado fica em cima: embaixo do teclado ninguém o veria.
        if (notice != null) ...[notice, const SizedBox(height: TaSpace.sm)],
        TextField(
          key: const ValueKey('profile-name-field'),
          controller: _name,
          textCapitalization: TextCapitalization.words,
          textInputAction: TextInputAction.done,
          autofillHints: const [AutofillHints.name],
          inputFormatters: [LengthLimitingTextInputFormatter(_max)],
          style: Theme.of(context).textTheme.headlineMedium,
          onSubmitted: (_) => submit(),
          decoration: InputDecoration(
            filled: true,
            fillColor: TaColors.paper,
            border: const OutlineInputBorder(),
          ),
        ),
      ],
    );
  }
}

/// Telefone com DDD pelo teclado da própria tela, como todo número no app.
class EditPhoneScreen extends StatefulWidget {
  const EditPhoneScreen({super.key});

  @override
  State<EditPhoneScreen> createState() => _EditPhoneScreenState();
}

class _EditPhoneScreenState extends State<EditPhoneScreen> {
  String _digits = '';

  /// Regra da API (`database/phone.ts`): DDD mais 8 ou 9 números.
  static final _valid = RegExp(r'^[1-9]\d{9,10}$');

  @override
  Widget build(BuildContext context) {
    final current = Services.of(context).auth.phone;
    return _EditPage(
      title: 'Telefone',
      question: 'Qual é o seu telefone?',
      hint: current == null
          ? 'Com o DDD.'
          : 'Com o DDD.\nHoje está: ${formatPhone(current)}',
      input: _digits,
      saveLabel: 'Guardar telefone',
      doneTitle: 'Telefone guardado',
      doneMessage: () => formatPhone(_digits),
      check: () => _valid.hasMatch(_digits)
          ? null
          : 'Digite o DDD e o número: 10 ou 11 números.',
      save: () => Services.of(context).updateProfile(phone: _digits),
      children: (_, notice) => [
        // O recado toma o lugar do número: o teclado não sai do lugar.
        Stack(
          alignment: Alignment.center,
          children: [
            Visibility.maintain(
              visible: notice == null,
              child: NumberDisplay(value: formatPhone(_digits)),
            ),
            ?notice,
          ],
        ),
        const SizedBox(height: TaSpace.md),
        NumberPad(
          value: _digits,
          onChanged: (value) => setState(() => _digits = value),
          maxLength: 11,
          compact: true,
        ),
      ],
    );
  }
}

/// Moldura das duas mudanças: conferir, guardar na base e confirmar em tela
/// fixa.
class _EditPage extends StatefulWidget {
  const _EditPage({
    required this.title,
    required this.question,
    required this.hint,
    this.input,
    required this.saveLabel,
    required this.doneTitle,
    required this.doneMessage,
    required this.check,
    required this.save,
    required this.children,
  });

  final String title;
  final String question;
  final String? hint;

  /// O que foi digitado no teclado da tela: mudando, o recado sai.
  final Object? input;
  final String saveLabel;
  final String doneTitle;
  final String Function() doneMessage;

  /// O que falta na resposta, ou nulo.
  final String? Function() check;
  final Future<ProfileProblem?> Function() save;

  /// Cada tela escolhe o lugar do recado: onde a pessoa vê sem a resposta
  /// sair do lugar.
  final List<Widget> Function(VoidCallback submit, Widget? notice) children;

  @override
  State<_EditPage> createState() => _EditPageState();
}

class _EditPageState extends State<_EditPage> {
  bool _sending = false;
  LoginFailure? _problem;

  @override
  void didUpdateWidget(_EditPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.input != widget.input) _problem = null;
  }

  Future<void> _submit() async {
    if (_sending) return;
    final missing = widget.check();
    if (missing != null) {
      setState(() => _problem = LoginFailure(Icons.error_outline, missing));
      return;
    }
    setState(() {
      _sending = true;
      _problem = null;
    });
    final problem = await widget.save();
    if (!mounted) return;
    if (problem == null) {
      final title = widget.doneTitle;
      final message = widget.doneMessage();
      Navigator.of(context).pushReplacement(
        MaterialPageRoute<void>(
          builder: (context) => GuidedDoneScreen(
            title: title,
            message: message,
            waitsToSend: false,
            againLabel: 'Voltar ao perfil',
            againIcon: Icons.arrow_back,
            onAgain: () => Navigator.of(context).pop(),
          ),
        ),
      );
      return;
    }
    setState(() {
      _sending = false;
      _problem = profileProblemWords(problem);
    });
  }

  @override
  Widget build(BuildContext context) {
    final problem = _problem;
    return GuidedPage(
      title: widget.title,
      question: widget.question,
      hint: widget.hint,
      speech: [
        widget.question,
        problem?.message ?? widget.hint ?? '',
      ].join(' '),
      footer: Row(
        children: [
          Expanded(
            child: GuidedFootButton(
              key: const ValueKey('profile-back'),
              icon: Icons.arrow_back,
              label: 'Voltar',
              onPressed: () => Navigator.of(context).pop(),
            ),
          ),
          const SizedBox(width: TaSpace.md),
          Expanded(
            flex: 2,
            child: GuidedFootButton(
              key: const ValueKey('profile-save'),
              icon: Icons.check,
              label: _sending ? 'Guardando…' : widget.saveLabel,
              primary: true,
              onPressed: _sending ? null : _submit,
            ),
          ),
        ],
      ),
      children: widget.children(
        _submit,
        problem == null
            ? null
            : LoginNotice(
                icon: problem.icon,
                message: problem.message,
                alert: problem.icon != Icons.wifi_off,
                compact: true,
              ),
      ),
    );
  }
}
