import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/herd_repository.dart';
import '../../domain/models.dart';
import '../animal/animal_screen.dart';
import 'new_animal_screen.dart';

/// Mesmo alcance da ação "Nascimento": quem cria animal no campo (Doc 7).
const _registerAccess = UiAccess(
  permissions: {'field.operate'},
  roles: {'OPER', 'PROD', 'TECN'},
  legacyRoles: {'OPER', 'PROD', 'TECN'},
);

void _openAnimal(BuildContext context, Animal animal) => Navigator.of(
  context,
).push(MaterialPageRoute(builder: (_) => AnimalScreen(animal: animal)));

/// Lista de animais da propriedade, com busca por qualquer identificador —
/// visual, RFID ou oficial. São informações distintas e a busca aceita as três
/// (Regra Fundamental de Identificação).
class AnimalsScreen extends StatefulWidget {
  const AnimalsScreen({super.key});

  @override
  State<AnimalsScreen> createState() => _AnimalsScreenState();
}

class _AnimalsScreenState extends State<AnimalsScreen> {
  String query = '';
  LifecycleStatus? statusFilter;
  String? sexFilter;
  String? paddockFilter;
  String ageFilter = 'Todas';
  String sort = 'Brinco';

  @override
  Widget build(BuildContext context) {
    if (UiProfileScope.styleOf(context).isGuided) return const _GuidedHerd();
    final services = Services.of(context);
    final t = Theme.of(context).textTheme;

    return SafeArea(
      child: ListenableBuilder(
        listenable: services.herd,
        builder: (context, _) {
          final q = query.replaceAll(' ', '').toLowerCase();
          final animals =
              services.herd.animals
                  .where((a) {
                    if (q.isEmpty) return true;
                    return a.visualTagNumber.contains(q) ||
                        a.rfidCode.replaceAll(' ', '').contains(q) ||
                        (a.secondaryRfidCode?.replaceAll(' ', '').contains(q) ??
                            false) ||
                        (a.officialAnimalId ?? '')
                            .replaceAll(' ', '')
                            .contains(q) ||
                        a.lot.toLowerCase().contains(q);
                  })
                  .where((a) {
                    if (statusFilter != null && a.status != statusFilter) {
                      return false;
                    }
                    if (sexFilter != null && a.sex != sexFilter) {
                      return false;
                    }
                    if (paddockFilter != null && a.paddockId != paddockFilter) {
                      return false;
                    }
                    final age = a.ageMonths;
                    return switch (ageFilter) {
                      '0–12 m' => age != null && age <= 12,
                      '13–24 m' => age != null && age >= 13 && age <= 24,
                      '25+ m' => age != null && age >= 25,
                      _ => true,
                    };
                  })
                  .toList()
                ..sort((a, b) {
                  switch (sort) {
                    case 'Peso':
                      return b.lastWeightKg.compareTo(a.lastWeightKg);
                    case 'GMD':
                      return b.gmdKgDay.compareTo(a.gmdKgDay);
                    default:
                      return a.visualTagNumber.compareTo(b.visualTagNumber);
                  }
                });

          return RefreshIndicator(
            onRefresh: services.herd.refresh,
            child: CustomScrollView(
              slivers: [
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(
                    TaSpace.md,
                    TaSpace.md,
                    TaSpace.md,
                    0,
                  ),
                  sliver: SliverList.list(
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text('Animais', style: t.displayMedium),
                          ),
                          if (_registerAccess.allows(services.auth))
                            IconButton(
                              tooltip: 'Cadastrar animal',
                              onPressed: () => Navigator.of(context).push(
                                MaterialPageRoute(
                                  builder: (_) => const NewAnimalScreen(),
                                ),
                              ),
                              icon: const Icon(Icons.add_circle_outline),
                            ),
                        ],
                      ),
                      Text(
                        services.herd.loadedFromServer
                            ? 'sincronizado com o servidor'
                            : 'dados locais deste aparelho',
                        style: t.bodySmall,
                      ),
                      const SizedBox(height: TaSpace.md),
                      TextField(
                        onChanged: (v) => setState(() => query = v),
                        decoration: InputDecoration(
                          hintText: 'Brinco, RFID, SISBOV ou lote',
                          prefixIcon: const Icon(Icons.search),
                          filled: true,
                          fillColor: TaColors.paper,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.all(TaRadius.rMd),
                            borderSide: BorderSide(color: TaColors.line),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.all(TaRadius.rMd),
                            borderSide: BorderSide(color: TaColors.line),
                          ),
                        ),
                      ),
                      const SizedBox(height: TaSpace.md),
                      Row(
                        children: [
                          Expanded(
                            child: DropdownButtonFormField<LifecycleStatus?>(
                              initialValue: statusFilter,
                              isExpanded: true,
                              decoration: const InputDecoration(
                                labelText: 'Status',
                                isDense: true,
                              ),
                              items: [
                                const DropdownMenuItem<LifecycleStatus?>(
                                  value: null,
                                  child: Text('Todos'),
                                ),
                                ...LifecycleStatus.values.map(
                                  (status) => DropdownMenuItem(
                                    value: status,
                                    child: Text(status.label),
                                  ),
                                ),
                              ],
                              onChanged: (value) =>
                                  setState(() => statusFilter = value),
                            ),
                          ),
                          const SizedBox(width: TaSpace.sm),
                          Expanded(
                            child: DropdownButtonFormField<String>(
                              initialValue: sort,
                              isExpanded: true,
                              decoration: const InputDecoration(
                                labelText: 'Ordenar',
                                isDense: true,
                              ),
                              items: const ['Brinco', 'Peso', 'GMD']
                                  .map(
                                    (item) => DropdownMenuItem(
                                      value: item,
                                      child: Text(item),
                                    ),
                                  )
                                  .toList(),
                              onChanged: (value) =>
                                  setState(() => sort = value ?? sort),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: TaSpace.sm),
                      Row(
                        children: [
                          Expanded(
                            child: DropdownButtonFormField<String?>(
                              initialValue: sexFilter,
                              isExpanded: true,
                              decoration: const InputDecoration(
                                labelText: 'Sexo',
                                isDense: true,
                              ),
                              items: const [
                                DropdownMenuItem<String?>(
                                  value: null,
                                  child: Text('Todos'),
                                ),
                                DropdownMenuItem<String?>(
                                  value: 'F',
                                  child: Text('Fêmeas'),
                                ),
                                DropdownMenuItem<String?>(
                                  value: 'M',
                                  child: Text('Machos'),
                                ),
                              ],
                              onChanged: (value) =>
                                  setState(() => sexFilter = value),
                            ),
                          ),
                          const SizedBox(width: TaSpace.sm),
                          Expanded(
                            child: DropdownButtonFormField<String>(
                              initialValue: ageFilter,
                              isExpanded: true,
                              decoration: const InputDecoration(
                                labelText: 'Idade',
                                isDense: true,
                              ),
                              items:
                                  const ['Todas', '0–12 m', '13–24 m', '25+ m']
                                      .map(
                                        (item) => DropdownMenuItem(
                                          value: item,
                                          child: Text(item),
                                        ),
                                      )
                                      .toList(),
                              onChanged: (value) => setState(
                                () => ageFilter = value ?? ageFilter,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: TaSpace.sm),
                      DropdownButtonFormField<String?>(
                        initialValue: paddockFilter,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: 'Pasto',
                          isDense: true,
                        ),
                        items: [
                          const DropdownMenuItem<String?>(
                            value: null,
                            child: Text('Todos os pastos'),
                          ),
                          ...services.herd.paddocks.map(
                            (paddock) => DropdownMenuItem<String?>(
                              value: paddock.id,
                              child: Text(paddock.name),
                            ),
                          ),
                        ],
                        onChanged: (value) =>
                            setState(() => paddockFilter = value),
                      ),
                      const SizedBox(height: TaSpace.md),
                      Text(
                        '${animals.length} animal(is) neste recorte',
                        style: t.labelMedium,
                      ),
                      const SizedBox(height: TaSpace.sm),
                    ],
                  ),
                ),
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(
                    TaSpace.md,
                    0,
                    TaSpace.md,
                    TaSpace.md,
                  ),
                  sliver: animals.isEmpty
                      ? SliverToBoxAdapter(
                          child: _EmptyState(herd: services.herd),
                        )
                      : SliverList.builder(
                          itemCount: animals.length,
                          itemBuilder: (_, i) => _AnimalRow(animal: animals[i]),
                        ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// Vazio tem causas diferentes e cada uma pede uma ação diferente: ainda
/// carregando, sem rede (não sei), recorte sem resultado ou rebanho vazio.
class _EmptyState extends StatelessWidget {
  const _EmptyState({required this.herd});

  final HerdRepository herd;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final kind = _emptyKind(herd);
    return Padding(
      padding: const EdgeInsets.only(top: TaSpace.lg),
      child: Column(
        children: [
          Icon(kind.icon, size: 96, color: TaColors.inkSoft),
          const SizedBox(height: TaSpace.sm),
          Text(kind.text, style: t.titleLarge, textAlign: TextAlign.center),
          if (kind == _Empty.loading) ...[
            const SizedBox(height: TaSpace.md),
            const CircularProgressIndicator(),
          ],
          if (kind == _Empty.unreachable) ...[
            const SizedBox(height: TaSpace.md),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
              onPressed: herd.refresh,
              icon: const Icon(Icons.refresh),
              label: const Text('Tentar de novo'),
            ),
          ],
        ],
      ),
    );
  }
}

enum _Empty {
  loading(Icons.downloading, 'Baixando os animais.'),
  unreachable(
    Icons.cloud_off_outlined,
    'A lista ainda não chegou. Ligue a internet uma vez.',
  ),
  filtered(Icons.search_off, 'Nenhum animal aqui.'),
  none(TaIcons.cow, 'Nenhum animal cadastrado.');

  const _Empty(this.icon, this.text);

  final IconData icon;
  final String text;
}

_Empty _emptyKind(HerdRepository herd) {
  if (herd.animals.isNotEmpty) return _Empty.filtered;
  if (herd.loading) return _Empty.loading;
  return herd.loadedFromServer ? _Empty.none : _Empty.unreachable;
}

enum _Filter {
  all('Todos', TaIcons.cow),
  females('Fêmeas', TaIcons.female),
  males('Machos', TaIcons.male),
  medicine('Em remédio', TaIcons.medicine),
  quarantine('Quarentena', TaIcons.sickness),
  gone('Saíram', TaIcons.truck);

  const _Filter(this.label, this.icon);

  final String label;
  final IconData icon;

  /// Quem saiu da fazenda só aparece em "Saíram".
  bool accepts(Animal a) => switch (this) {
    all => a.isOnFarm,
    females => a.isOnFarm && a.sex == 'F',
    males => a.isOnFarm && a.sex == 'M',
    medicine => a.isOnFarm && a.inWithdrawal,
    quarantine => a.status == LifecycleStatus.quarantined,
    gone => !a.isOnFarm,
  };
}

/// Passo a passo: achar pelo brinco, escolher por figura e rolar a lista.
class _GuidedHerd extends StatefulWidget {
  const _GuidedHerd();

  @override
  State<_GuidedHerd> createState() => _GuidedHerdState();
}

class _GuidedHerdState extends State<_GuidedHerd> {
  _Filter selected = _Filter.all;

  @override
  Widget build(BuildContext context) {
    final herd = Services.of(context).herd;
    final t = Theme.of(context).textTheme;

    return SafeArea(
      child: ListenableBuilder(
        listenable: herd,
        builder: (context, _) {
          final filters = [
            for (final f in _Filter.values)
              if ((f != _Filter.quarantine && f != _Filter.gone) ||
                  herd.animals.any(f.accepts))
                f,
          ];
          final filter = filters.contains(selected) ? selected : _Filter.all;
          final animals = herd.animals.where(filter.accepts).toList()
            ..sort((a, b) => a.visualTagNumber.compareTo(b.visualTagNumber));
          final count = animals.length == 1
              ? '1 animal'
              : '${animals.length} animais';
          final perLine = isWideScreen(context) ? 2 : 1;
          final speech = herd.animals.isEmpty
              ? _emptyKind(herd).text
              : '${filter.label}: $count. Para achar um, toque em Procurar '
                    'brinco. Ou escolha uma figura.';

          return AutoSpeak(
            text: speech,
            child: RefreshIndicator(
              onRefresh: herd.refresh,
              child: CustomScrollView(
                slivers: [
                  SliverPadding(
                    padding: const EdgeInsets.all(TaSpace.md),
                    sliver: SliverToBoxAdapter(
                      child: GuidedWidth(
                        child: GuidedSplit(
                          leadFlex: 2,
                          bodyFlex: 3,
                          lead: [
                            Text('Animais', style: t.displayMedium),
                            const SizedBox(height: TaSpace.md),
                            GuidedBigButton(
                              icon: TaIcons.tag,
                              label: 'Procurar brinco',
                              primary: true,
                              onTap: () => Navigator.of(context).push(
                                MaterialPageRoute(
                                  builder: (_) => const _FindAnimalScreen(),
                                ),
                              ),
                            ),
                          ],
                          body: [
                            if (herd.animals.isNotEmpty) ...[
                              const SizedBox(height: TaSpace.md),
                              _FilterGrid(
                                filters: filters,
                                selected: filter,
                                onSelected: (f) => setState(() => selected = f),
                              ),
                              const SizedBox(height: TaSpace.md),
                              Text(
                                count,
                                textAlign: TextAlign.center,
                                style: t.displayLarge,
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                  ),
                  SliverPadding(
                    padding: const EdgeInsets.fromLTRB(
                      TaSpace.md,
                      0,
                      TaSpace.md,
                      TaSpace.md,
                    ),
                    sliver: animals.isEmpty
                        ? SliverToBoxAdapter(child: _EmptyState(herd: herd))
                        : SliverList.builder(
                            // Tela larga: dois animais por linha.
                            itemCount: (animals.length / perLine).ceil(),
                            itemBuilder: (context, i) => Padding(
                              padding: const EdgeInsets.only(
                                bottom: TaSpace.sm,
                              ),
                              child: GuidedWidth(
                                child: perLine == 1
                                    ? _GuidedRow(animal: animals[i])
                                    : Row(
                                        children: [
                                          for (var c = 0; c < perLine; c++) ...[
                                            if (c > 0)
                                              const SizedBox(width: TaSpace.sm),
                                            Expanded(
                                              child:
                                                  i * perLine + c <
                                                      animals.length
                                                  ? _GuidedRow(
                                                      animal:
                                                          animals[i * perLine +
                                                              c],
                                                    )
                                                  : const SizedBox(),
                                            ),
                                          ],
                                        ],
                                      ),
                              ),
                            ),
                          ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

/// Figuras que quebram linha; menores que `GuidedPicture` para a lista não
/// sumir da primeira tela.
class _FilterGrid extends StatelessWidget {
  const _FilterGrid({
    required this.filters,
    required this.selected,
    required this.onSelected,
  });

  final List<_Filter> filters;
  final _Filter selected;
  final ValueChanged<_Filter> onSelected;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final scale = MediaQuery.textScalerOf(context).scale(1);
    const radius = BorderRadius.all(TaRadius.rMd);
    return LayoutBuilder(
      builder: (context, box) {
        final columns = (box.maxWidth / (104 * scale.clamp(1.0, 1.1)))
            .floor()
            .clamp(2, 6);
        final width = (box.maxWidth - TaSpace.sm * (columns - 1)) / columns;
        return Wrap(
          spacing: TaSpace.sm,
          runSpacing: TaSpace.sm,
          children: [
            for (final f in filters)
              SizedBox(
                width: width,
                child: Semantics(
                  button: true,
                  selected: f == selected,
                  label: f.label,
                  excludeSemantics: true,
                  onTap: () => onSelected(f),
                  child: Material(
                    key: ValueKey('herd-filter-${f.name}'),
                    color: f == selected ? TaColors.tagYellow : TaColors.paper,
                    shape: RoundedRectangleBorder(
                      borderRadius: radius,
                      side: BorderSide(
                        color: f == selected ? TaColors.stamp : TaColors.edge,
                        width: f == selected ? 4 : 2,
                      ),
                    ),
                    child: InkWell(
                      borderRadius: radius,
                      onTap: () => onSelected(f),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 96),
                        child: Padding(
                          padding: const EdgeInsets.all(TaSpace.sm),
                          child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Icon(
                                f.icon,
                                size: 44,
                                color: f == selected
                                    ? TaColors.stamp
                                    : TaColors.ink,
                              ),
                              FittedBox(
                                fit: BoxFit.scaleDown,
                                child: Text(
                                  f.label,
                                  maxLines: 1,
                                  style: t.titleMedium!.copyWith(
                                    color: f == selected
                                        ? TaColors.stamp
                                        : TaColors.ink,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}

class _GuidedRow extends StatelessWidget {
  const _GuidedRow({required this.animal});

  final Animal animal;

  @override
  Widget build(BuildContext context) {
    final (IconData, String)? flag = switch (animal.status) {
      LifecycleStatus.dead => (TaIcons.skull, 'Morreu'),
      LifecycleStatus.inTransit => (TaIcons.truck, 'No caminhão'),
      LifecycleStatus.slaughtered => (TaIcons.truck, 'Abatido'),
      LifecycleStatus.closed => (TaIcons.gate, 'Saiu da fazenda'),
      LifecycleStatus.quarantined => (TaIcons.sickness, 'Quarentena'),
      _ => animal.inWithdrawal ? (TaIcons.medicine, 'Em remédio') : null,
    };
    return Semantics(
      hint: flag?.$2,
      child: AnimalRow(
        animal: animal,
        onTap: () => _openAnimal(context, animal),
        trailing: flag == null
            ? null
            : Icon(flag.$1, size: 40, color: TaColors.clay),
      ),
    );
  }
}

class _FindAnimalScreen extends StatelessWidget {
  const _FindAnimalScreen();

  @override
  Widget build(BuildContext context) => GuidedPage(
    title: 'Procurar brinco',
    question: 'Qual é o brinco?',
    speech: 'Passe o leitor no brinco, ou digite o número.',
    children: [
      AnimalFinder(
        onFound: (animal) => Navigator.of(context).pushReplacement(
          MaterialPageRoute(builder: (_) => AnimalScreen(animal: animal)),
        ),
      ),
    ],
  );
}

/// Animais na fazenda que ainda não podem ir para abate, o que vence antes
/// primeiro. O alerta conta por aqui, para número e lista nunca divergirem.
List<Animal> animalsInWithdrawal(HerdRepository herd) =>
    herd.animals.where((a) => a.isOnFarm && a.inWithdrawal).toList()
      ..sort((a, b) => a.withdrawalUntil!.compareTo(b.withdrawalUntil!));

String withdrawalLeft(DateTime until) {
  final days = until.difference(DateTime.now()).inDays;
  if (days <= 0) return 'termina hoje';
  return days == 1 ? 'falta 1 dia' : 'faltam $days dias';
}

class WithdrawalAnimalsScreen extends StatelessWidget {
  const WithdrawalAnimalsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final herd = Services.of(context).herd;
    final t = Theme.of(context).textTheme;
    return ListenableBuilder(
      listenable: herd,
      builder: (context, _) {
        final animals = animalsInWithdrawal(herd);
        final speech = animals.isEmpty
            ? 'Nenhum animal em remédio.'
            : 'Em remédio: ${animals.length}. Não pode mandar para abate.';
        return AutoSpeak(
          text: speech,
          child: Scaffold(
            appBar: guidedAppBar(context, title: 'Em remédio', speech: speech),
            body: SafeArea(
              top: false,
              child: animals.isEmpty
                  ? Center(child: Text(speech, style: t.titleLarge))
                  : ListView.builder(
                      padding: const EdgeInsets.all(TaSpace.md),
                      itemCount: animals.length,
                      itemBuilder: (context, i) => Padding(
                        padding: const EdgeInsets.only(bottom: TaSpace.md),
                        child: GuidedWidth(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _GuidedRow(animal: animals[i]),
                              Text(
                                '${dayFmt.format(animals[i].withdrawalUntil!)}'
                                ' · ${withdrawalLeft(animals[i].withdrawalUntil!)}',
                                textAlign: TextAlign.center,
                                style: t.titleMedium,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
            ),
          ),
        );
      },
    );
  }
}

class _AnimalRow extends StatelessWidget {
  const _AnimalRow({required this.animal});
  final Animal animal;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final flag = !animal.isOnFarm
        ? animal.status.label
        : animal.status == LifecycleStatus.quarantined
        ? 'Quarentena'
        : (animal.inWithdrawal ? 'Carência' : null);

    return Padding(
      padding: const EdgeInsets.only(bottom: TaSpace.sm),
      child: TaCard(
        onTap: () => _openAnimal(context, animal),
        padding: const EdgeInsets.all(TaSpace.sm),
        child: Row(
          children: [
            // Miniatura do brinco: o número estampado é como o operador
            // reconhece o animal a três metros de distância.
            Container(
              width: 56,
              height: 56,
              decoration: BoxDecoration(
                color: TaColors.tagYellow,
                borderRadius: BorderRadius.all(TaRadius.rSm),
                border: Border.fromBorderSide(
                  BorderSide(color: TaColors.tagYellowDeep),
                ),
              ),
              alignment: Alignment.center,
              child: Text(
                animal.visualTagNumber,
                style: t.titleMedium!.copyWith(color: TaColors.stamp),
              ),
            ),
            const SizedBox(width: TaSpace.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(animal.shortDescription, style: t.titleMedium),
                  Text(animal.rfidCode, style: t.labelSmall),
                ],
              ),
            ),
            if (flag != null)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 5,
                ),
                decoration: BoxDecoration(
                  color: TaColors.clayBg,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  flag,
                  style: t.bodySmall!.copyWith(
                    color: TaColors.clay,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              )
            else
              Icon(Icons.chevron_right, color: TaColors.inkSoft),
          ],
        ),
      ),
    );
  }
}
