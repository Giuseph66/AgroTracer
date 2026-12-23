import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import '../animal/animal_screen.dart';
import '../animals/new_animal_screen.dart';
import '../areas/move_screen.dart';
import '../home/home_actions.dart' show homeActionCatalog, registerTagAccess;
import '../identifier/reidentification_screen.dart';
import '../vaccination/vaccination_screen.dart';
import '../weighing/weighing_screen.dart';

/// Ler brinco (M24/M25): acha o animal pelo chip ou pelo número e pergunta o
/// que fazer. Consultar não é fato de domínio (não há evento de leitura no
/// Doc 5): esta tela não grava nada.
class ReadScreen extends StatefulWidget {
  const ReadScreen({super.key});

  @override
  State<ReadScreen> createState() => _ReadScreenState();
}

class _ReadScreenState extends State<ReadScreen> {
  String? _animalId;
  String? _unknownChip;

  void _restart() => setState(() {
    _animalId = null;
    _unknownChip = null;
  });

  void _show(Animal animal) => setState(() {
    _animalId = animal.animalId;
    _unknownChip = null;
  });

  @override
  Widget build(BuildContext context) {
    final herd = Services.of(context).herd;
    return ListenableBuilder(
      listenable: herd,
      builder: (context, _) {
        final animal = _animalId == null ? null : herd.byId(_animalId!);
        final searching = animal == null && _unknownChip == null;
        return PopScope(
          canPop: searching,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) _restart();
          },
          child: animal != null
              ? _found(context, animal)
              : _unknownChip != null
              ? _unknown(context, _unknownChip!)
              : _search(),
        );
      },
    );
  }

  Widget _search() => GuidedPage(
    key: const ValueKey('read-search'),
    title: 'Ler brinco',
    question: 'Qual é o animal?',
    speech: 'Encoste o leitor no brinco do animal, ou digite o número.',
    children: [
      AnimalFinder(
        onFound: _show,
        onUnknownRfid: (code) => setState(() => _unknownChip = code),
      ),
    ],
  );

  Widget _found(BuildContext context, Animal animal) {
    final services = Services.of(context);
    final auth = services.auth;
    bool allowed(String id) =>
        homeActionCatalog.firstWhere((a) => a.id == id).access.allows(auth);

    final state = _AnimalState.of(animal);
    final sex = animal.sex == 'F' ? 'Fêmea' : 'Macho';
    final weight = animal.lastWeightKg > 0
        ? '${NumberFormat('0.#', 'en').format(animal.lastWeightKg).replaceAll('.', ',')} kg'
        : 'Sem peso';
    final paddock = services.herd.paddocks
        .where((p) => p.id == animal.paddockId)
        .firstOrNull
        ?.name;
    final pasture = paddock ?? 'Pasto não informado';
    final digits = animal.visualTagNumber.split('').join(' ');

    void open(Widget screen) =>
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));

    // R14: quem não está na fazenda não recebe manejo.
    final actions = <Widget>[
      if (animal.isOnFarm) ...[
        if (allowed('weighing'))
          _action(
            'weigh',
            TaIcons.scale,
            'Pesar',
            () => open(WeighingScreen(animal: animal)),
            primary: true,
          ),
        if (allowed('vaccination'))
          _action(
            'vaccinate',
            TaIcons.needle,
            'Vacinar',
            () => open(VaccinationScreen(initialAnimal: animal)),
          ),
        if (reidentificationAccess.allows(auth))
          _action(
            'retag',
            TaIcons.tag,
            'Trocar brinco',
            () => open(ReidentificationScreen(animal: animal)),
          ),
        if (moveAccess.allows(auth))
          _action(
            'move',
            TaIcons.fence,
            'Mudar pasto',
            () => open(MoveScreen(animal: animal)),
          ),
      ],
      _action(
        'details',
        TaIcons.cow,
        'Ver tudo',
        () => open(AnimalScreen(animal: animal)),
      ),
    ];

    return GuidedPage(
      key: ValueKey('read-found-${animal.animalId}'),
      title: 'Ler brinco',
      question: 'O que fazer?',
      speech:
          'Brinco $digits. $sex. ${state.label}. $weight. $pasture. '
          'O que fazer?',
      onBack: _restart,
      footer: _again('Ler outro'),
      children: [
        GuidedSplit(
          lead: [
            // Brinco e dados lado a lado: o que dá para fazer tem de aparecer sem
            // rolar.
            Row(
              children: [
                EarTag(number: animal.visualTagNumber),
                const SizedBox(width: TaSpace.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: TaSpace.xs,
                    children: [
                      _Fact(
                        animal.sex == 'F' ? TaIcons.female : TaIcons.male,
                        sex,
                      ),
                      _Fact(TaIcons.weightKg, weight),
                      _Fact(TaIcons.fence, pasture),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: TaSpace.md),
            _StateBanner(state),
            const SizedBox(height: TaSpace.md),
          ],
          body: [_grid(actions)],
        ),
      ],
    );
  }

  Widget _unknown(BuildContext context, String code) {
    final t = Theme.of(context).textTheme;
    final canRegister = registerTagAccess.allows(Services.of(context).auth);
    return GuidedPage(
      key: const ValueKey('read-unknown'),
      title: 'Ler brinco',
      question: 'Brinco sem cadastro',
      speech:
          'Este brinco não está na sua lista. '
          '${canRegister ? 'Você pode ler de novo ou registrar o brinco.' : 'Leia de novo ou avise a fazenda.'}',
      onBack: _restart,
      footer: _again('Ler outro'),
      children: [
        GuidedSplit(
          lead: [
            Icon(Icons.help_outline, size: 120, color: TaColors.clay),
            const SizedBox(height: TaSpace.sm),
            Text(code, textAlign: TextAlign.center, style: t.labelMedium),
            const SizedBox(height: TaSpace.lg),
          ],
          body: [
            _grid([
              _action(
                'retry',
                Icons.sensors,
                'Ler de novo',
                _restart,
                primary: true,
              ),
              if (canRegister)
                _action(
                  'register',
                  TaIcons.tag,
                  'Registrar brinco',
                  () => _register(code),
                ),
            ]),
          ],
        ),
      ],
    );
  }

  Future<void> _register(String code) async {
    final registered = await Navigator.of(context).push<Animal>(
      MaterialPageRoute(builder: (_) => NewAnimalScreen(rfid: code)),
    );
    if (mounted && registered != null) _show(registered);
  }

  Widget _action(
    String id,
    IconData icon,
    String label,
    VoidCallback onTap, {
    bool primary = false,
  }) => GuidedBigButton(
    key: ValueKey('read-$id'),
    icon: icon,
    label: label,
    onTap: onTap,
    primary: primary,
  );

  Widget _grid(List<Widget> actions) => Builder(
    builder: (context) => EqualHeightGrid(
      columnsFor: (width) => GuidedBigButton.columnsFor(context, width),
      children: actions,
    ),
  );

  Widget _again(String label) => OutlinedButton.icon(
    key: const ValueKey('read-again'),
    style: OutlinedButton.styleFrom(
      minimumSize: Size(0, isShortScreen(context) ? 64 : 88),
    ),
    onPressed: _restart,
    icon: const Icon(Icons.sensors),
    label: Text(label),
  );
}

class _AnimalState {
  const _AnimalState(this.icon, this.label, {this.alert = false});

  factory _AnimalState.of(Animal animal) {
    if (!animal.isOnFarm) {
      final why = switch (animal.status) {
        LifecycleStatus.dead => 'morreu',
        LifecycleStatus.inTransit => 'em viagem',
        LifecycleStatus.slaughtered => 'abatido',
        _ => null,
      };
      return _AnimalState(
        animal.status == LifecycleStatus.dead ? TaIcons.skull : TaIcons.truck,
        why == null ? 'Saiu da fazenda' : 'Fora da fazenda: $why',
        alert: true,
      );
    }
    if (animal.inWithdrawal) {
      final until = DateFormat(
        'dd/MM',
      ).format(animal.withdrawalUntil!.toLocal());
      return _AnimalState(
        Icons.timer_outlined,
        'Em carência até $until',
        alert: true,
      );
    }
    if (animal.status == LifecycleStatus.quarantined) {
      return const _AnimalState(
        Icons.warning_amber_rounded,
        'Em quarentena',
        alert: true,
      );
    }
    return const _AnimalState(Icons.check_circle_outline, 'Bom para manejar');
  }

  final IconData icon;
  final String label;
  final bool alert;
}

class _StateBanner extends StatelessWidget {
  const _StateBanner(this.state);

  final _AnimalState state;

  @override
  Widget build(BuildContext context) {
    final color = state.alert ? TaColors.clay : TaColors.sage;
    return Container(
      key: const ValueKey('read-state'),
      padding: const EdgeInsets.symmetric(
        horizontal: TaSpace.md,
        vertical: TaSpace.sm,
      ),
      decoration: BoxDecoration(
        color: state.alert ? TaColors.clayBg : TaColors.sageBg,
        borderRadius: const BorderRadius.all(TaRadius.rLg),
        border: Border.all(color: color, width: 3),
      ),
      child: Row(
        children: [
          Icon(state.icon, size: 40, color: color),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: Text(
              state.label,
              style: Theme.of(
                context,
              ).textTheme.titleLarge!.copyWith(color: color),
            ),
          ),
        ],
      ),
    );
  }
}

/// Figura e valor lado a lado: sexo, peso e pasto.
class _Fact extends StatelessWidget {
  const _Fact(this.icon, this.text);

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Icon(icon, size: 30, color: TaColors.ink),
      const SizedBox(width: TaSpace.sm),
      Flexible(
        child: Text(text, style: Theme.of(context).textTheme.titleMedium),
      ),
    ],
  );
}
