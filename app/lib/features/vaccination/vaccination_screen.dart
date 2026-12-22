import 'package:flutter/material.dart';
import 'package:uuid/uuid.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';

const _uuid = Uuid();

const _months = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
  'agosto', 'setembro', 'outubro', 'novembro', 'dezembro', //
];

/// "18 de janeiro"; o ano só aparece quando não é o atual.
String dateInWords(DateTime date) {
  final words = '${date.day} de ${_months[date.month - 1]}';
  return date.year == DateTime.now().year ? words : '$words de ${date.year}';
}

/// Número do brinco dígito a dígito, para a voz.
String spokenTag(String tag) =>
    tag.isEmpty ? 'sem número' : tag.split('').join(' ');

// Via em palavras; o código é o que vai no evento.
const vaccineRoutes = {
  'SC': 'Embaixo da pele',
  'IM': 'No músculo',
  'IV': 'Na veia',
  'ORAL': 'Pela boca',
  'POUR_ON': 'No lombo',
};

const maleBrucellosis = 'Macho não toma vacina de brucelose.';

enum _Mode { one, several, paddock }

/// Vacina ou remédio: um evento por animal, ligados por um `batchId` comum —
/// audita a aplicação coletiva sem fazer do lote o sujeito do histórico.
class VaccinationScreen extends StatefulWidget {
  const VaccinationScreen({super.key, Animal? animal, Animal? initialAnimal})
    : animal = animal ?? initialAnimal;

  /// Animal já em mãos: pula a pergunta "Quais animais?".
  final Animal? animal;

  @override
  State<VaccinationScreen> createState() => _VaccinationScreenState();
}

class _VaccinationScreenState extends State<VaccinationScreen> {
  VetProduct? _product;
  _Mode? _mode;
  String? _paddockId;
  final _selected = <String, Animal>{};
  String _dose = '';
  String? _route;
  final _lot = TextEditingController();
  int _finderRound = 0;
  bool _saved = false;

  /// Por que o último brinco tocado não entrou.
  String? _refusal;

  // R14: quem saiu da fazenda não recebe aplicação.
  late final Animal? _preset = (widget.animal?.isOnFarm ?? false)
      ? widget.animal
      : null;

  @override
  void initState() {
    super.initState();
    final preset = _preset;
    if (preset != null) _selected[preset.animalId] = preset;
  }

  @override
  void dispose() {
    _lot.dispose();
    super.dispose();
  }

  double get _doseValue => parsePadNumber(_dose) ?? 0;

  /// Os escolhidos que podem receber o produto. Trocar o produto depois de
  /// escolher não pode levar macho para a vacina de brucelose.
  List<Animal> get _targets => [
    for (final animal in _selected.values)
      if (!brucellosisBlocksMale(_product, animal)) animal,
  ];

  bool get _presetRefused =>
      _preset != null && brucellosisBlocksMale(_product, _preset);

  String get _doseText =>
      _dose.endsWith(',') ? _dose.substring(0, _dose.length - 1) : _dose;

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final guided = UiProfileScope.styleOf(context).isGuided;
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) => GuidedSteps(
        title: 'Vacinar',
        finishLabel: 'Vacinar',
        finishIcon: TaIcons.needle,
        onFinish: () => _save(services),
        steps: [
          _productStep(services),
          if (_preset == null) _animalsStep(services),
          _doseStep(),
          _routeStep(),
          _confirmStep(guided),
        ],
      ),
    );
  }

  GuidedStep _productStep(AppServices services) {
    final products = services.herd.vetProducts;
    return GuidedStep(
      question: 'O que vai dar?',
      canAdvance: _product != null && !_presetRefused,
      blockedReason: _presetRefused ? maleBrucellosis : 'Toque no produto.',
      builder: (_) => products.isEmpty
          ? const _Notice(noProductsText)
          : GuidedList(
              children: [
                for (final item in products)
                  VetProductCard(
                    key: ValueKey('vac-product-${item.code}'),
                    product: item,
                    selected: _product?.code == item.code,
                    onTap: () => setState(() {
                      _product = item;
                      _refusal = null;
                    }),
                  ),
              ],
            ),
    );
  }

  Widget _modePictures() {
    Widget picture(_Mode mode, IconData icon, String label) => GuidedPicture(
      key: ValueKey('vac-mode-${mode.name}'),
      icon: icon,
      label: label,
      selected: false,
      onTap: () => setState(() => _mode = mode),
    );
    return EqualHeightGrid(
      columnsFor: (_) => 2,
      children: [
        picture(_Mode.one, TaIcons.cow, 'Um animal'),
        picture(_Mode.several, TaIcons.tag, 'Vários'),
        picture(_Mode.paddock, TaIcons.fence, 'Um pasto inteiro'),
      ],
    );
  }

  /// Primeiro a figura do jeito de escolher, depois os brincos, no mesmo passo.
  GuidedStep _animalsStep(AppServices services) {
    final count = _targets.length;
    final males = _selected.length - count;
    final question = switch (_mode) {
      null => 'Quais animais?',
      _Mode.paddock => 'Qual pasto?',
      _Mode.several => 'Quais brincos?',
      _Mode.one => 'Qual animal?',
    };
    return GuidedStep(
      question: question,
      // Escolhendo um a um, a contagem já aparece junto do teclado.
      hint: count == 0 || _mode != _Mode.paddock
          ? null
          : (count == 1 ? '1 animal' : '$count animais'),
      canAdvance: count > 0,
      blockedReason: _mode == null ? 'Toque numa figura.' : 'Escolha o animal.',
      builder: (_) => _mode == null
          ? _modePictures()
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_mode == _Mode.paddock) ..._paddockChoices(services),
                // Um a um, a recusa aparece junto do número.
                if (_mode == _Mode.paddock && males > 0) ...[
                  _Notice(
                    males == 1
                        ? '1 macho ficou de fora. $maleBrucellosis'
                        : '$males machos ficaram de fora. $maleBrucellosis',
                    icon: Icons.warning_amber_rounded,
                  ),
                  const SizedBox(height: TaSpace.sm),
                ],
                if (_mode == _Mode.several ||
                    (_mode == _Mode.one && count == 0))
                  AnimalFinder(
                    // Chave nova limpa o número para o próximo da fila.
                    key: ValueKey('vac-finder-$_finderRound'),
                    warning: _refusal,
                    note: count == 0
                        ? null
                        : (count == 1 ? '1 animal' : '$count animais'),
                    onFound: (animal) => setState(() {
                      _finderRound++;
                      if (brucellosisBlocksMale(_product, animal)) {
                        _refusal =
                            'Brinco ${animal.visualTagNumber} é macho. '
                            '$maleBrucellosis';
                        return;
                      }
                      _refusal = null;
                      _selected[animal.animalId] = animal;
                    }),
                  ),
                if (count > 0) ...[
                  const SizedBox(height: TaSpace.md),
                  Wrap(
                    spacing: TaSpace.sm,
                    runSpacing: TaSpace.sm,
                    children: [
                      for (final animal in _targets)
                        _RemovableTag(
                          animal: animal,
                          onRemove: () =>
                              setState(() => _selected.remove(animal.animalId)),
                        ),
                    ],
                  ),
                ],
                const SizedBox(height: TaSpace.md),
                OutlinedButton.icon(
                  key: const ValueKey('vac-change-mode'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 88),
                  ),
                  onPressed: () => setState(() {
                    _mode = null;
                    _paddockId = null;
                    _refusal = null;
                    _selected.clear();
                  }),
                  icon: const Icon(Icons.swap_horiz),
                  label: const Text('Outro jeito'),
                ),
              ],
            ),
    );
  }

  List<Widget> _paddockChoices(AppServices services) {
    final herd = services.herd;
    if (herd.paddocks.isEmpty) {
      return const [_Notice('Nenhum pasto neste aparelho.')];
    }
    return [
      for (final paddock in herd.paddocks) ...[
        Builder(
          builder: (_) {
            // Conta o que está no aparelho, não o total do servidor.
            final inside = herd.animals
                .where((a) => a.paddockId == paddock.id && a.isOnFarm)
                .toList();
            return GuidedChoice(
              key: ValueKey('vac-paddock-${paddock.id}'),
              label: paddock.name,
              detail: inside.isEmpty
                  ? 'sem animais'
                  : (inside.length == 1
                        ? '1 animal'
                        : '${inside.length} animais'),
              selected: _paddockId == paddock.id,
              onTap: () => setState(() {
                _paddockId = paddock.id;
                _selected
                  ..clear()
                  ..addEntries(inside.map((a) => MapEntry(a.animalId, a)));
              }),
            );
          },
        ),
        const SizedBox(height: TaSpace.sm),
      ],
      const SizedBox(height: TaSpace.sm),
    ];
  }

  GuidedStep _doseStep() => GuidedStep(
    question: 'Quanto deu?',
    hint: 'Em cada animal.',
    canAdvance: _doseValue > 0,
    blockedReason: 'Digite a dose.',
    builder: (_) => DoseEntry(
      value: _dose,
      onChanged: (value) => setState(() => _dose = value),
    ),
  );

  GuidedStep _routeStep() => GuidedStep(
    question: 'Por onde?',
    canAdvance: _route != null,
    blockedReason: 'Toque em um.',
    builder: (_) => GuidedList(
      spacing: TaSpace.sm,
      children: [
        for (final entry in vaccineRoutes.entries)
          GuidedChoice(
            key: ValueKey('vac-route-${entry.key}'),
            label: entry.value,
            selected: _route == entry.key,
            onTap: () => setState(() => _route = entry.key),
          ),
      ],
    ),
  );

  GuidedStep _confirmStep(bool guided) {
    final product = _product;
    final animals = _targets;
    final count = animals.length;
    final days = product?.withdrawalSlaughterDays ?? 0;
    final until = dateInWords(DateTime.now().add(Duration(days: days)));
    final who = count == 1
        ? 'o brinco ${spokenTag(animals.single.visualTagNumber)}'
        : '$count animais'
              '${count <= 6 ? ': brincos ${animals.map((a) => spokenTag(a.visualTagNumber)).join(', ')}' : ''}';
    final speech =
        'Vacinar $who com ${product?.name ?? ''}. $_doseText mililitros em cada, '
        '${(vaccineRoutes[_route] ?? '').toLowerCase()}. '
        '${days > 0 ? 'Carência até $until.' : 'Sem carência.'}';

    return GuidedStep(
      question: 'Está certo?',
      speech: speech,
      canAdvance:
          count > 0 && product != null && _doseValue > 0 && _route != null,
      blockedReason: 'Volte e complete.',
      builder: (context) {
        final t = Theme.of(context).textTheme;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            TaCard(
              child: Column(
                children: [
                  if (count == 1)
                    _Tag(animals.single)
                  else ...[
                    Text(
                      '$count',
                      key: const ValueKey('vac-count'),
                      style: t.displayLarge!.copyWith(fontSize: 72),
                    ),
                    Text('animais', style: t.titleLarge),
                  ],
                  const SizedBox(height: TaSpace.sm),
                  Text(
                    product?.name ?? '',
                    textAlign: TextAlign.center,
                    style: t.headlineMedium,
                  ),
                  Text('$_doseText ml em cada', style: t.titleLarge),
                  Text(vaccineRoutes[_route] ?? '', style: t.titleLarge),
                ],
              ),
            ),
            const SizedBox(height: TaSpace.md),
            WithdrawalBox(days: days, until: until),
            // Lote do frasco é opcional: no Passo a passo não se pergunta.
            if (!guided) ...[
              const SizedBox(height: TaSpace.md),
              TextField(
                controller: _lot,
                decoration: const InputDecoration(
                  labelText: 'Lote do frasco (se tiver)',
                ),
              ),
            ],
          ],
        );
      },
    );
  }

  void _save(AppServices services) {
    final product = _product;
    final animals = _targets;
    if (_saved ||
        product == null ||
        animals.isEmpty ||
        _doseValue <= 0 ||
        _route == null) {
      return;
    }
    _saved = true;
    final batchId = _uuid.v7();
    final lot = _lot.text.trim();
    recordFieldEvents(services, [
      for (final animal in animals)
        vaccinationEvent(
          animal,
          product,
          dose: _doseText,
          route: _route,
          batchId: batchId,
          lot: lot,
        ),
    ]);
    final count = animals.length;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message: count == 1
              ? '${product.name}. Sobe sozinho quando tiver internet.'
              : '$count animais, ${product.name}. '
                    'Sobem sozinhos quando tiver internet.',
          picture: count == 1 ? _Tag(animals.single) : null,
          againLabel: 'Vacinar outros',
          againIcon: TaIcons.needle,
          onAgain: () => Navigator.of(doneContext).pushReplacement(
            MaterialPageRoute(builder: (_) => const VaccinationScreen()),
          ),
        ),
      ),
    );
  }
}

/// O brinco desenhado tem caixa fixa: o número não acompanha a fonte do
/// sistema, senão sai da placa.
class _Tag extends StatelessWidget {
  const _Tag(this.animal);

  final Animal animal;

  @override
  Widget build(BuildContext context) => MediaQuery.withNoTextScaling(
    child: EarTag(number: animal.visualTagNumber),
  );
}

const noProductsText =
    'A lista de vacinas e remédios não chegou neste aparelho. '
    'Ligue a internet uma vez para baixar.';

/// "Quanto deu?": a dose em mililitros e o teclado.
class DoseEntry extends StatelessWidget {
  const DoseEntry({super.key, required this.value, required this.onChanged});

  final String value;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) => GuidedSplit(
    lead: [
      NumberDisplay(value: value, unit: 'ml'),
      const SizedBox(height: TaSpace.sm),
    ],
    body: [
      NumberPad(
        value: value,
        decimal: true,
        maxLength: 5,
        onChanged: onChanged,
      ),
    ],
  );
}

/// Vacina ou remédio como escolha grande, com a carência à vista.
class VetProductCard extends StatelessWidget {
  const VetProductCard({
    super.key,
    required this.product,
    required this.selected,
    required this.onTap,
  });

  final VetProduct product;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    const radius = BorderRadius.all(TaRadius.rLg);
    final fg = selected ? TaColors.stamp : TaColors.ink;
    final waits = product.withdrawalSlaughterDays > 0;
    final alert = selected ? TaColors.stamp : TaColors.clay;
    return Semantics(
      button: true,
      selected: selected,
      label: '${product.name}, ${product.withdrawalLabel}',
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: selected ? TaColors.tagYellow : TaColors.paper,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(
            color: selected ? TaColors.stamp : TaColors.edge,
            width: selected ? 4 : 2,
          ),
        ),
        child: InkWell(
          borderRadius: radius,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 112),
            child: Padding(
              padding: const EdgeInsets.all(TaSpace.md),
              child: Row(
                children: [
                  Icon(
                    selected
                        ? Icons.check_circle
                        : product.kind == 'VACCINE'
                        ? TaIcons.needle
                        : TaIcons.medicine,
                    size: 56,
                    color: fg,
                  ),
                  const SizedBox(width: TaSpace.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          product.name,
                          style: t.headlineMedium!.copyWith(color: fg),
                        ),
                        if (waits)
                          Row(
                            children: [
                              Icon(Icons.timer_outlined, color: alert),
                              const SizedBox(width: TaSpace.xs),
                              Expanded(
                                child: Text(
                                  product.withdrawalLabel,
                                  style: t.titleMedium!.copyWith(color: alert),
                                ),
                              ),
                            ],
                          )
                        else
                          Text(
                            product.withdrawalLabel,
                            style: t.bodyLarge!.copyWith(color: fg),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _RemovableTag extends StatelessWidget {
  const _RemovableTag({required this.animal, required this.onRemove});

  final Animal animal;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final tag = animal.visualTagNumber.isEmpty
        ? 'sem brinco'
        : animal.visualTagNumber;
    return Semantics(
      button: true,
      label: 'Tirar brinco $tag',
      excludeSemantics: true,
      onTap: onRemove,
      child: FilledButton.icon(
        key: ValueKey('vac-remove-${animal.animalId}'),
        style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
        onPressed: onRemove,
        icon: const Icon(Icons.close, size: 30),
        label: Text(tag),
      ),
    );
  }
}

/// Até quando o animal não pode ir para o abate.
class WithdrawalBox extends StatelessWidget {
  const WithdrawalBox({super.key, required this.days, required this.until});

  final int days;
  final String until;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final color = days > 0 ? TaColors.clay : TaColors.sage;
    return Container(
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: days > 0 ? TaColors.clayBg : TaColors.sageBg,
        borderRadius: const BorderRadius.all(TaRadius.rLg),
        border: Border.all(color: color, width: 2),
      ),
      child: Row(
        children: [
          Icon(
            days > 0 ? Icons.event_busy : Icons.event_available,
            size: 64,
            color: color,
          ),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: Text(
              days > 0 ? 'Sem abate até $until' : 'Sem carência',
              style: t.titleLarge!.copyWith(color: color),
            ),
          ),
        ],
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice(this.text, {this.icon = Icons.cloud_off_outlined});

  final String text;
  final IconData icon;

  @override
  Widget build(BuildContext context) => TaCard(
    child: Row(
      children: [
        Icon(icon, color: TaColors.inkSoft, size: 40),
        const SizedBox(width: TaSpace.md),
        Expanded(
          child: Text(text, style: Theme.of(context).textTheme.bodyLarge),
        ),
      ],
    ),
  );
}
