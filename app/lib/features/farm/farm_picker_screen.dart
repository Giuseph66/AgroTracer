import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';

/// Fazendas em que dá para trabalhar: só existe o que trocar com mais de uma.
/// A atual entra sempre, mesmo desativada, para a pessoa se achar na lista.
List<Farm> pickableFarms(AuthSession auth) => auth.onlyDrives
    ? const []
    : [
        for (final farm in auth.farms)
          if (farm.active || farm.id == auth.identity.propertyId) farm,
      ];

bool canSwitchFarm(AuthSession auth) => pickableFarms(auth).length > 1;

void openFarmPicker(BuildContext context) => Navigator.of(
  context,
).push(MaterialPageRoute<void>(builder: (_) => const FarmPickerScreen()));

/// Trocar de fazenda: nomes grandes, um toque e pronto. O que já foi
/// registrado continua na fazenda em que foi feito.
class FarmPickerScreen extends StatelessWidget {
  const FarmPickerScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final auth = services.auth;
    final farms = pickableFarms(auth);

    return GuidedPage(
      title: 'Fazenda',
      question: 'Em qual fazenda você está?',
      speech:
          'Em qual fazenda você está? '
          '${farms.map((f) => f.name).join('. ')}.',
      children: [
        for (final farm in farms) ...[
          GuidedChoice(
            key: ValueKey('farm-${farm.id}'),
            label: farm.name,
            detail: farm.municipality.isEmpty ? null : farm.municipality,
            leading: Icon(TaIcons.barn, size: 48, color: TaColors.ink),
            selected: farm.id == auth.identity.propertyId,
            onTap: () {
              Navigator.of(context).pop();
              if (farm.id == auth.identity.propertyId) return;
              auth.chooseFarm(farm);
              if (services.voice.auto) {
                services.voice.speak('Agora: ${farm.name}.');
              }
            },
          ),
          const SizedBox(height: TaSpace.md),
        ],
      ],
    );
  }
}

/// Nome da fazenda que se toca para trocar. [onDark] sobre o verde-pasto.
class FarmButton extends StatelessWidget {
  const FarmButton({super.key, this.onDark = false});

  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final auth = Services.of(context).auth;
    // É usado como `const`: sem ouvir a sessão, o nome antigo ficaria na tela.
    return ListenableBuilder(
      listenable: auth,
      builder: (context, _) => _button(context, auth.identity.propertyName),
    );
  }

  Widget _button(BuildContext context, String name) {
    final color = onDark ? TaColors.paperInk : TaColors.ink;
    return Semantics(
      button: true,
      label: '$name. Trocar de fazenda',
      excludeSemantics: true,
      onTap: () => openFarmPicker(context),
      child: OutlinedButton(
        key: const ValueKey('farm-button'),
        style: OutlinedButton.styleFrom(
          foregroundColor: color,
          side: BorderSide(
            color: onDark ? TaColors.paperInkSoft : TaColors.edge,
            width: 2,
          ),
          minimumSize: const Size(0, 64),
          padding: const EdgeInsets.symmetric(
            horizontal: TaSpace.md,
            vertical: TaSpace.sm,
          ),
        ),
        onPressed: () => openFarmPicker(context),
        child: Row(
          children: [
            const Icon(TaIcons.barn, size: 32),
            const SizedBox(width: TaSpace.md),
            Expanded(
              child: Text(
                name,
                style: Theme.of(
                  context,
                ).textTheme.titleLarge!.copyWith(color: color),
              ),
            ),
            const Icon(Icons.swap_horiz, size: 32),
          ],
        ),
      ),
    );
  }
}
