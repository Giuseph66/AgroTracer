import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../domain/models.dart';
import '../../features/vaccination/vaccination_screen.dart' show dateInWords;
import '../theme/tokens.dart';

/// Carência no brete: fundo vermelho, figura e palavra. Avisa e não bloqueia,
/// o animal está na balança e a fila não espera. [large] é a versão de tela
/// cheia, depois que o serviço foi gravado ou o animal foi apartado.
class WithdrawalAlert extends StatelessWidget {
  const WithdrawalAlert(
    this.animal, {
    super.key,
    this.large = false,
    this.strip = false,
  });

  /// Só com [Animal.inWithdrawal].
  final Animal animal;
  final bool large;

  /// Faixa baixa, para dividir a tela com o teclado.
  final bool strip;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final day = animal.withdrawalUntil!.toLocal();
    // Na faixa, a data curta: por extenso ela quebraria em três linhas.
    final until = strip
        ? 'até ${DateFormat('dd/MM').format(day)}'
        : 'até ${dateInWords(day)}';
    final icon = Icon(
      Icons.no_food_outlined,
      size: large
          ? 88
          : strip
          ? 24
          : 40,
      color: TaColors.onClay,
    );
    final words = large
        ? Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  'CARÊNCIA',
                  style: t.displayMedium!.copyWith(color: TaColors.onClay),
                ),
              ),
              Text(
                until,
                textAlign: TextAlign.center,
                style: t.titleLarge!.copyWith(color: TaColors.onClay),
              ),
            ],
          )
        : Text(
            'Em carência $until',
            style: t.titleMedium!.copyWith(color: TaColors.onClay),
          );
    return Semantics(
      liveRegion: true,
      label: 'Carência $until',
      excludeSemantics: true,
      child: Container(
        key: const ValueKey('withdrawal-alert'),
        width: double.infinity,
        margin: EdgeInsets.only(bottom: strip ? 0 : TaSpace.sm),
        padding: strip
            ? const EdgeInsets.symmetric(horizontal: TaSpace.sm, vertical: 2)
            : EdgeInsets.all(large ? TaSpace.lg : TaSpace.sm),
        decoration: BoxDecoration(
          color: TaColors.clay,
          borderRadius: const BorderRadius.all(TaRadius.rLg),
        ),
        child: large
            ? Column(
                children: [
                  icon,
                  const SizedBox(height: TaSpace.sm),
                  words,
                ],
              )
            : Row(
                children: [
                  icon,
                  const SizedBox(width: TaSpace.md),
                  Expanded(child: words),
                ],
              ),
      ),
    );
  }
}

/// O que dizer depois de pesar, contra o último peso conhecido. Nulo quando não
/// há peso anterior: sem base não se diz que engordou.
String? weightTrend(double kg, double lastKg) {
  if (lastKg <= 0) return null;
  // Em décimos: 198,6 - 198 não vira 0,5999999999999943.
  final tenths = (kg * 10).round() - (lastKg * 10).round();
  if (tenths == 0) return 'Mesmo peso';
  final diff = (tenths.abs() / 10).toStringAsFixed(tenths % 10 == 0 ? 0 : 1);
  return '${tenths > 0 ? 'Engordou' : 'Emagreceu'} '
      '${diff.replaceAll('.', ',')} kg';
}

/// Seta para cima ou para baixo, grande, com a palavra embaixo.
class WeightTrend extends StatelessWidget {
  const WeightTrend({super.key, required this.kg, required this.lastKg});

  final double kg;
  final double lastKg;

  @override
  Widget build(BuildContext context) {
    final text = weightTrend(kg, lastKg);
    if (text == null) return const SizedBox.shrink();
    final gained = text.startsWith('Engordou');
    final lost = text.startsWith('Emagreceu');
    final color = gained
        ? TaColors.sage
        : lost
        ? TaColors.clay
        : TaColors.ink;
    return Column(
      key: const ValueKey('weight-trend'),
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(
          gained
              ? Icons.arrow_upward
              : lost
              ? Icons.arrow_downward
              : Icons.drag_handle,
          size: 88,
          color: color,
        ),
        Text(
          text,
          textAlign: TextAlign.center,
          style: Theme.of(
            context,
          ).textTheme.headlineMedium!.copyWith(color: color),
        ),
      ],
    );
  }
}
