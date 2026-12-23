import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/services.dart';
import '../../core/terms.dart';
import '../../core/theme/tokens.dart';

/// Depois de entrar, os termos aparecem uma vez por pessoa. Aceite guardado no
/// aparelho (ou já dado em outro) não pergunta de novo.
class TermsGate extends StatefulWidget {
  const TermsGate({super.key, required this.child});

  final Widget child;

  @override
  State<TermsGate> createState() => _TermsGateState();
}

class _TermsGateState extends State<TermsGate> {
  String? _actor;

  /// Nulo enquanto o aparelho ainda não respondeu.
  bool? _ask;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final actor = Services.of(context).auth.identity.actorId;
    if (actor == _actor) return;
    _actor = actor;
    _ask = null;
    unawaited(_load(actor));
  }

  Future<void> _load(String actor) async {
    final services = Services.of(context);
    final prefs = await SharedPreferences.getInstance();
    final done =
        prefs.getString(termsKey(actor))?.startsWith('$termsVersion|') == true;
    var accepted = done;
    if (done) {
      unawaited(sendPendingTerms(services.api, actor));
    } else {
      try {
        accepted = await services.api.acceptedTerms() == termsVersion;
        if (accepted) {
          await prefs.setString(
            termsKey(actor),
            '$termsVersion|${DateTime.now().toIso8601String()}|sent',
          );
        }
      } catch (_) {
        // Sem rede: pergunta aqui mesmo.
      }
    }
    if (mounted && actor == _actor) setState(() => _ask = !accepted);
  }

  Future<void> _agree() async {
    final services = Services.of(context);
    final actor = _actor!;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      termsKey(actor),
      '$termsVersion|${DateTime.now().toIso8601String()}',
    );
    if (mounted) setState(() => _ask = false);
    await sendPendingTerms(services.api, actor);
  }

  @override
  Widget build(BuildContext context) => switch (_ask) {
    false => widget.child,
    true => _Welcome(onAgree: _agree),
    null => Scaffold(backgroundColor: TaColors.pasture),
  };
}

const _points = <(IconData, String, String)>[
  (
    Icons.person_outline,
    'A entrada é só sua',
    'O que for registrado fica no seu nome. Não empreste o celular destravado.',
  ),
  (
    Icons.place_outlined,
    'O que fica guardado',
    'O que você anota, o seu aparelho e, só na viagem ligada, a posição.',
  ),
  (
    Icons.shield_outlined,
    'Celular perdido',
    'Avise a fazenda: ela bloqueia o telefone na hora.',
  ),
];

/// O resumo em três linhas e um botão. O texto inteiro fica a um toque.
class _Welcome extends StatelessWidget {
  const _Welcome({required this.onAgree});

  final VoidCallback onAgree;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Scaffold(
      backgroundColor: TaColors.pasture,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Column(
              children: [
                Expanded(
                  child: Center(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.all(TaSpace.lg),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          // Verde sobre verde some: a placa amarela dá fundo.
                          Center(
                            child: Container(
                              padding: const EdgeInsets.all(TaSpace.md),
                              decoration: BoxDecoration(
                                color: TaColors.tagYellow,
                                borderRadius: BorderRadius.all(TaRadius.rLg),
                              ),
                              child: Image.asset(
                                'assets/branding/simbolo.png',
                                height: 64,
                              ),
                            ),
                          ),
                          const SizedBox(height: TaSpace.lg),
                          Text(
                            'Antes de começar',
                            textAlign: TextAlign.center,
                            style: t.headlineMedium!.copyWith(
                              color: TaColors.paperInk,
                            ),
                          ),
                          const SizedBox(height: TaSpace.xl),
                          for (final (icon, title, text) in _points)
                            Padding(
                              padding: const EdgeInsets.only(
                                bottom: TaSpace.lg,
                              ),
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Container(
                                    width: 48,
                                    height: 48,
                                    decoration: BoxDecoration(
                                      color: TaColors.tagYellow,
                                      borderRadius: BorderRadius.all(
                                        TaRadius.rSm,
                                      ),
                                    ),
                                    child: Icon(icon, color: TaColors.stamp),
                                  ),
                                  const SizedBox(width: TaSpace.md),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          title,
                                          style: t.titleMedium!.copyWith(
                                            color: TaColors.paperInk,
                                          ),
                                        ),
                                        Text(
                                          text,
                                          style: t.bodyMedium!.copyWith(
                                            color: TaColors.paperInkSoft,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(
                    TaSpace.lg,
                    0,
                    TaSpace.lg,
                    TaSpace.md,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      FilledButton(
                        key: const ValueKey('terms-agree'),
                        style: FilledButton.styleFrom(
                          backgroundColor: TaColors.tagYellow,
                          foregroundColor: TaColors.stamp,
                          minimumSize: const Size.fromHeight(56),
                        ),
                        onPressed: onAgree,
                        child: const Text('Li e concordo'),
                      ),
                      TextButton(
                        key: const ValueKey('terms-read'),
                        style: TextButton.styleFrom(
                          foregroundColor: TaColors.paperInk,
                          minimumSize: const Size.fromHeight(56),
                        ),
                        onPressed: () => Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) => const TermsScreen(),
                          ),
                        ),
                        child: const Text('Ler os termos completos'),
                      ),
                    ],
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

/// O texto inteiro, em assuntos que abrem um por vez. Funciona sem internet.
class TermsScreen extends StatelessWidget {
  const TermsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final groups = <String, List<(String, List<String>)>>{};
    for (final (full, lines) in termsSections) {
      final [group, part] = full.split(': ');
      groups.putIfAbsent(group, () => []).add((part, lines));
    }
    return Scaffold(
      appBar: AppBar(title: const Text('Termos e privacidade')),
      body: ListView(
        padding: EdgeInsets.only(
          bottom: TaSpace.xl + MediaQuery.viewPaddingOf(context).bottom,
        ),
        children: [
          for (final MapEntry(key: group, value: parts) in groups.entries) ...[
            Padding(
              padding: const EdgeInsets.fromLTRB(
                TaSpace.md,
                TaSpace.lg,
                TaSpace.md,
                TaSpace.xs,
              ),
              child: Text(group, style: t.titleLarge),
            ),
            for (final (part, lines) in parts)
              ExpansionTile(
                title: Text(part, style: t.titleMedium),
                shape: const Border(),
                expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
                childrenPadding: const EdgeInsets.fromLTRB(
                  TaSpace.md,
                  0,
                  TaSpace.md,
                  TaSpace.sm,
                ),
                children: [
                  for (final line in lines)
                    Padding(
                      padding: const EdgeInsets.only(bottom: TaSpace.sm),
                      child: Text(line, style: t.bodyLarge),
                    ),
                ],
              ),
          ],
          Padding(
            padding: const EdgeInsets.all(TaSpace.md),
            child: Text(
              'Versão de 23/12/2026, a segunda. Este texto ainda vai passar '
              'pela revisão de um advogado.',
              style: t.bodySmall,
            ),
          ),
        ],
      ),
    );
  }
}
