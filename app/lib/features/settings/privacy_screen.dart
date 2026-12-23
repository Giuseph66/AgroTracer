import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/terms.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';

const _intro = 'O celular e o que você faz no sistema ficam registrados.';

class PrivacyScreen extends StatefulWidget {
  const PrivacyScreen({super.key});

  @override
  State<PrivacyScreen> createState() => _PrivacyScreenState();
}

class _PrivacyScreenState extends State<PrivacyScreen> {
  /// Hora do toque, guardada no aparelho; nula enquanto ninguém marcou.
  DateTime? _acceptedAt;
  bool _loaded = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_loaded) {
      _loaded = true;
      unawaited(_load());
    }
  }

  Future<void> _load() async {
    final services = Services.of(context);
    final actor = services.auth.identity.actorId;
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(termsKey(actor))?.split('|');
    if (saved == null || saved.first != termsVersion || !mounted) return;
    setState(() => _acceptedAt = DateTime.parse(saved[1]));
    await sendPendingTerms(services.api, actor);
  }

  /// Fica no aparelho na hora; sem internet vai quando a rede voltar.
  Future<void> _accept() async {
    final services = Services.of(context);
    final actor = services.auth.identity.actorId;
    final now = DateTime.now();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      termsKey(actor),
      '$termsVersion|${now.toIso8601String()}',
    );
    if (mounted) setState(() => _acceptedAt = now);
    await sendPendingTerms(services.api, actor);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return GuidedPage(
      title: 'Meus dados',
      question: 'O que fica guardado',
      hint: _intro,
      speech: '$_intro Toque no alto-falante de cada parte para ouvir.',
      children: [
        for (final (title, lines) in termsSections) ...[
          TaCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(child: Text(title, style: t.titleLarge)),
                    ListenButton('$title. ${lines.join(' ')}', onDark: false),
                  ],
                ),
                for (final line in lines) ...[
                  const SizedBox(height: TaSpace.sm),
                  Text(line, style: t.bodyLarge),
                ],
              ],
            ),
          ),
          const SizedBox(height: TaSpace.md),
        ],
        Text(
          'Versão de 23/12/2026, a segunda. Este texto ainda vai passar pela revisão de um advogado.',
          style: t.bodySmall,
        ),
        const SizedBox(height: TaSpace.md),
        if (_acceptedAt == null)
          FilledButton(
            key: const ValueKey('terms-accept'),
            style: FilledButton.styleFrom(
              minimumSize: Size.fromHeight(TaMetrics.tap),
            ),
            onPressed: _accept,
            child: const Text('Li e entendi'),
          )
        else
          Text('Você já marcou que leu.', style: t.titleMedium),
      ],
    );
  }
}
