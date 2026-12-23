import 'package:flutter/material.dart';

import '../../core/terms.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/common.dart';

/// Recado de quem tentou entrar sem marcar.
const termsAsk = 'Marque que concorda com os termos para entrar.';

/// "Li e concordo", com o texto a um toque. Sem isto marcado não se entra.
class TermsCheck extends StatelessWidget {
  const TermsCheck({
    super.key,
    required this.agreed,
    required this.onChanged,
    this.onTag = false,
  });

  final bool agreed;
  final ValueChanged<bool> onChanged;

  /// Sobre o amarelo do brinco a tinta é escura.
  final bool onTag;

  @override
  Widget build(BuildContext context) {
    final ink = onTag ? TaColors.stamp : TaColors.paperInk;
    final text = Theme.of(context).textTheme.titleMedium!.copyWith(color: ink);
    // Altura fixa: a entrada mede o que cabe antes de desenhar.
    return SizedBox(
      height: 56,
      child: Row(
        children: [
          Expanded(
            flex: 2,
            child: MergeSemantics(
              child: InkWell(
                key: const ValueKey('terms-check'),
                borderRadius: const BorderRadius.all(TaRadius.rSm),
                onTap: () => onChanged(!agreed),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 56),
                  child: Row(
                    children: [
                      Checkbox(
                        value: agreed,
                        onChanged: (value) => onChanged(value ?? false),
                        side: BorderSide(color: ink, width: 2),
                        activeColor: TaColors.tagYellow,
                        checkColor: TaColors.stamp,
                      ),
                      Expanded(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Text('Li e concordo', style: text),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Flexible(
            child: TextButton(
              key: const ValueKey('terms-read'),
              style: TextButton.styleFrom(
                foregroundColor: ink,
                minimumSize: const Size(56, 56),
                padding: const EdgeInsets.symmetric(horizontal: TaSpace.xs),
              ),
              onPressed: () async {
                final agrees = await showDialog<bool>(
                  context: context,
                  builder: (_) => const _TermsDialog(),
                );
                if (agrees == true) onChanged(true);
              },
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  'Ver termos',
                  style: text.copyWith(decoration: TextDecoration.underline),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _TermsDialog extends StatelessWidget {
  const _TermsDialog();

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Dialog.fullscreen(
      child: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              child: ListView.separated(
                padding: const EdgeInsets.all(TaSpace.md),
                itemCount: termsSections.length,
                separatorBuilder: (_, _) => const SizedBox(height: TaSpace.md),
                itemBuilder: (context, index) {
                  final (title, lines) = termsSections[index];
                  return TaCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Expanded(child: Text(title, style: t.titleLarge)),
                            ListenButton(
                              '$title. ${lines.join(' ')}',
                              onDark: false,
                            ),
                          ],
                        ),
                        for (final line in lines) ...[
                          const SizedBox(height: TaSpace.sm),
                          Text(line, style: t.bodyLarge),
                        ],
                      ],
                    ),
                  );
                },
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(TaSpace.md),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: TaSpace.sm,
                children: [
                  FilledButton(
                    key: const ValueKey('terms-agree'),
                    style: FilledButton.styleFrom(
                      minimumSize: Size.fromHeight(TaMetrics.tap),
                    ),
                    onPressed: () => Navigator.pop(context, true),
                    child: const Text('Concordo com os termos'),
                  ),
                  OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      minimumSize: Size.fromHeight(TaMetrics.tap),
                    ),
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Fechar os termos'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
