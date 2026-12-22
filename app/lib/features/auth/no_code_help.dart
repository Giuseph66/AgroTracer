import 'package:flutter/material.dart';

import '../../core/theme/tokens.dart';

/// "Não tenho código": o que pedir a quem cuida da fazenda, em três figuras.
class NoCodeHelp extends StatelessWidget {
  const NoCodeHelp({super.key});

  static const speech =
      'Peça o código a quem cuida da fazenda. No site, a pessoa abre Pessoas '
      'e toca em Gerar código do celular. Depois você digita os 8 números '
      'aqui. O código vale pouco tempo e uma vez só.';

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'Peça o código na fazenda',
          textAlign: TextAlign.center,
          style: t.headlineMedium!.copyWith(color: TaColors.paperInk),
        ),
        const SizedBox(height: TaSpace.md),
        _step(context, Icons.person, 'Fale com quem cuida da fazenda'),
        _step(
          context,
          Icons.computer,
          'No site: Pessoas, "Gerar código do celular"',
        ),
        _step(context, Icons.dialpad, 'Digite os 8 números aqui'),
        _step(context, Icons.timer_outlined, 'Vale pouco tempo e uma vez só'),
      ],
    );
  }

  Widget _step(BuildContext context, IconData icon, String text) => Container(
    margin: const EdgeInsets.only(bottom: TaSpace.sm),
    padding: const EdgeInsets.all(TaSpace.md),
    decoration: BoxDecoration(
      color: TaColors.paper,
      borderRadius: const BorderRadius.all(TaRadius.rLg),
      border: Border.all(color: TaColors.edge, width: 2),
    ),
    child: Row(
      children: [
        Icon(icon, size: 56, color: TaColors.pastureInk),
        const SizedBox(width: TaSpace.md),
        Expanded(
          child: Text(
            text,
            style: Theme.of(
              context,
            ).textTheme.titleLarge!.copyWith(color: TaColors.ink),
          ),
        ),
      ],
    ),
  );
}
