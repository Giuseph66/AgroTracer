import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';
import '../vaccination/vaccination_screen.dart';
import 'pass_screen.dart';

/// Acima disso o prazo aparece em cor de alerta.
const _urgentDays = 30;

/// Brincos por grupo "só para mostrar"; o resto vira "e mais N".
const _maxTags = 60;

const _whoApplies = 'Quem aplica é veterinário ou vacinador cadastrado.';

/// Como o app recebe o animal sem brinco visual (`ApiClient`).
bool _hasTag(Animal animal) =>
    animal.visualTagNumber.isNotEmpty && animal.visualTagNumber != '—';

/// Bezerra a vacinar: quanto ela tem e quantos dias restam (0 = último dia).
class _Due {
  const _Due(this.animal, this.months, this.daysLeft);

  final Animal animal;
  final int months;
  final int daysLeft;

  String get age => months == 1 ? '1 mês' : '$months meses';

  String get deadline => switch (daysLeft) {
    0 => 'Último dia: hoje',
    1 => 'Falta 1 dia',
    _ => 'Faltam $daysLeft dias',
  };
}

/// Fêmeas da fazenda sem a vacina, separadas pelo que dá para fazer.
class _Heifers {
  final due = <_Due>[];
  final tooOld = <Animal>[];
  final noBirthDate = <Animal>[];

  /// Cache gravado antes de o aparelho guardar o nascimento: não é "sem data".
  var outdated = 0;

  factory _Heifers.of(AppServices services, DateTime now) {
    final today = DateTime(now.year, now.month, now.day);
    final result = _Heifers._();
    for (final animal in services.herd.animals) {
      if (animal.sex != 'F' || !animal.isOnFarm) continue;
      // O que está na fila conta como feito.
      if (hasBrucellosisDose(animal, services.herd, services.outbox)) continue;
      final birth = animal.birthDate;
      if (birth == null) {
        if (animal.ageMonths == null) {
          result.noBirthDate.add(animal);
        } else {
          result.outdated++;
        }
        continue;
      }
      final months = completedMonths(birth, today);
      if (months >= 8) {
        result.tooOld.add(animal);
      } else if (inBrucellosisAge(birth, today)) {
        final end = completesMonths(birth, 8);
        // Contas em UTC: horário de verão não encurta um dia.
        final days = DateTime.utc(
          end.year,
          end.month,
          end.day,
        ).difference(DateTime.utc(today.year, today.month, today.day)).inDays;
        result.due.add(_Due(animal, months, days - 1));
      }
    }
    result.due.sort(
      (a, b) => a.daysLeft != b.daysLeft
          ? a.daysLeft.compareTo(b.daysLeft)
          : a.animal.visualTagNumber.compareTo(b.animal.visualTagNumber),
    );
    return result;
  }

  _Heifers._();
}

/// Quem precisa da vacina de brucelose, a mais urgente primeiro.
class BrucellosisScreen extends StatelessWidget {
  const BrucellosisScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) => StreamBuilder<void>(
        stream: services.outbox.changes,
        builder: (context, _) => _build(context, services),
      ),
    );
  }

  Widget _build(BuildContext context, AppServices services) {
    final herd = services.herd;
    final heifers = _Heifers.of(services, DateTime.now());
    final due = heifers.due;
    final products = [
      for (final p in herd.vetProducts)
        if (p.target == brucellosisTarget) p,
    ];
    final canVaccinate = passAccess(
      PassService.vaccinate,
    ).allows(services.auth);

    // Cada estado com a sua figura: quem não lê não pode ver "sem internet"
    // onde o rebanho está vazio.
    final (IconData, String)? noAnimals = herd.animals.isNotEmpty
        ? null
        : herd.loading
        ? (Icons.hourglass_empty, 'Carregando os animais...')
        : herd.loadedFromServer
        ? (TaIcons.cow, 'Nenhum animal nesta fazenda.')
        : herd.lastError != null
        ? (
            Icons.cloud_off_outlined,
            'Sem internet. A lista de animais ainda não chegou neste aparelho.',
          )
        : (
            Icons.cloud_download_outlined,
            'A lista de animais ainda não chegou neste aparelho. '
                'Ligue a internet uma vez para baixar.',
          );
    final outdated = heifers.outdated == 0
        ? null
        : 'Ligue a internet uma vez para atualizar as datas de nascimento.';
    // Sem produto não há botão: a tela diz (e fala) por quê.
    final noProduct = products.isNotEmpty
        ? null
        : herd.loadedFromServer && herd.vetProducts.isNotEmpty
        ? 'Falta marcar a vacina de brucelose no site, em Vacinas e remédios.'
        : 'A lista de vacinas não está atualizada neste aparelho. '
              'Ligue a internet uma vez para baixar.';
    final nothingDue =
        noAnimals == null && due.isEmpty && heifers.outdated == 0;

    final count = due.length == 1 ? '1 bezerra' : '${due.length} bezerras';
    // Sem brinco não há o que ler: viram uma linha, com a quantidade.
    final tagged = [
      for (final d in due)
        if (_hasTag(d.animal)) d,
    ];
    final untagged = [
      for (final d in due)
        if (!_hasTag(d.animal)) d,
    ];
    return GuidedPage(
      title: 'Brucelose',
      question: 'Quem vacinar?',
      speech: [
        'Brucelose',
        ?noAnimals?.$2,
        if (noAnimals == null) ...[?outdated, ?noProduct],
        if (nothingDue) 'Nenhuma bezerra para vacinar agora',
        if (due.isNotEmpty)
          '$count para vacinar. A mais urgente: '
              '${_hasTag(due.first.animal) ? 'brinco ${spokenTag(due.first.animal.visualTagNumber)}' : 'sem brinco'}, '
              '${due.first.deadline}',
        _whoApplies,
      ].join('. '),
      footer: canVaccinate && due.isNotEmpty && products.isNotEmpty
          ? FilledButton.icon(
              key: const ValueKey('bruc-vaccinate'),
              style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
              onPressed: () => _vaccinate(context, products, due),
              icon: const Icon(TaIcons.needle),
              label: const Text('Vacinar agora'),
            )
          : null,
      children: [
        const _Note(Icons.medical_services_outlined, _whoApplies),
        if (noAnimals != null)
          _Note(noAnimals.$1, noAnimals.$2)
        else ...[
          if (!herd.loadedFromServer)
            const _Note(
              Icons.cloud_off_outlined,
              'Lista guardada no aparelho. Pode estar desatualizada.',
            ),
          if (outdated != null) _Note(Icons.cloud_download_outlined, outdated),
          if (noProduct != null)
            _Note(Icons.warning_amber_rounded, noProduct, alert: true),
          if (nothingDue)
            const _Note(
              Icons.check_circle_outline,
              'Nenhuma bezerra para vacinar agora.',
            ),
          if (due.isNotEmpty)
            GuidedList(
              children: [
                for (final item in tagged) _DueCard(item),
                // A lista vem da mais urgente: a primeira dá o prazo da linha.
                if (untagged.isNotEmpty)
                  _UntaggedDue(untagged.length, untagged.first),
              ],
            ),
          if (heifers.tooOld.isNotEmpty)
            _Group(
              key: const ValueKey('bruc-too-old'),
              title: 'Passou da idade',
              detail: 'Sem vacina anotada. Fale com o veterinário.',
              animals: heifers.tooOld,
            ),
          if (heifers.noBirthDate.isNotEmpty)
            _Group(
              key: const ValueKey('bruc-no-birth'),
              title: 'Sem data de nascimento',
              detail: 'Complete a data no site.',
              animals: heifers.noBirthDate,
            ),
        ],
      ],
    );
  }

  Future<void> _vaccinate(
    BuildContext context,
    List<VetProduct> products,
    List<_Due> due,
  ) async {
    final services = Services.of(context);
    final navigator = Navigator.of(context);
    final product = products.length == 1
        ? products.single
        : await navigator.push(
            MaterialPageRoute<VetProduct>(
              builder: (_) => _WhichVaccine(products),
            ),
          );
    if (product == null) return;
    await navigator.push(
      MaterialPageRoute<void>(
        builder: (_) => PassScreen(
          services: {
            PassService.vaccinate,
            if (passAccess(PassService.official).allows(services.auth))
              PassService.official,
          },
          product: product,
          animals: [for (final item in due) item.animal],
        ),
      ),
    );
  }
}

class _WhichVaccine extends StatelessWidget {
  const _WhichVaccine(this.products);

  final List<VetProduct> products;

  @override
  Widget build(BuildContext context) => GuidedPage(
    title: 'Brucelose',
    question: 'Qual vacina?',
    children: [
      GuidedList(
        children: [
          for (final product in products)
            VetProductCard(
              key: ValueKey('bruc-product-${product.code}'),
              product: product,
              selected: false,
              onTap: () => Navigator.of(context).pop(product),
            ),
        ],
      ),
    ],
  );
}

class _DueCard extends StatelessWidget {
  const _DueCard(this.item);

  final _Due item;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final urgent = item.daysLeft <= _urgentDays;
    final color = urgent ? TaColors.clay : TaColors.ink;
    final tag = item.animal.visualTagNumber;
    return Semantics(
      label: 'Brinco $tag, ${item.age}. ${item.deadline}',
      excludeSemantics: true,
      child: TaCard(
        key: ValueKey('bruc-due-${item.animal.animalId}'),
        child: Wrap(
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: TaSpace.lg,
          runSpacing: TaSpace.sm,
          children: [
            EarTag(number: tag, size: EarTagSize.large),
            Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  item.age,
                  textAlign: TextAlign.center,
                  style: t.headlineMedium,
                ),
                if (urgent)
                  Icon(Icons.timer_outlined, size: 40, color: TaColors.clay),
                Text(
                  item.deadline,
                  textAlign: TextAlign.center,
                  style: t.titleLarge!.copyWith(color: color),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// As sem brinco a vacinar, numa linha só.
class _UntaggedDue extends StatelessWidget {
  const _UntaggedDue(this.count, this.first);

  final int count;
  final _Due first;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final urgent = first.daysLeft <= _urgentDays;
    return TaCard(
      key: const ValueKey('bruc-due-untagged'),
      child: Column(
        children: [
          Text(
            'Sem brinco: $count',
            textAlign: TextAlign.center,
            style: t.headlineMedium,
          ),
          if (urgent)
            Icon(Icons.timer_outlined, size: 40, color: TaColors.clay),
          Text(
            count == 1 ? first.deadline : 'A mais urgente. ${first.deadline}',
            textAlign: TextAlign.center,
            style: t.titleLarge!.copyWith(
              color: urgent ? TaColors.clay : TaColors.ink,
            ),
          ),
        ],
      ),
    );
  }
}

/// Grupo que só se mostra: brincos pequenos e o que fazer.
class _Group extends StatelessWidget {
  const _Group({
    super.key,
    required this.title,
    required this.detail,
    required this.animals,
  });

  final String title;
  final String detail;
  final List<Animal> animals;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final tagged = animals.where(_hasTag).toList();
    final shown = tagged.take(_maxTags).toList();
    final untagged = animals.length - tagged.length;
    return Padding(
      padding: const EdgeInsets.only(top: TaSpace.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('$title (${animals.length})', style: t.headlineSmall),
          Text(detail, style: t.bodyLarge!.copyWith(color: TaColors.inkSoft)),
          const SizedBox(height: TaSpace.sm),
          Wrap(
            spacing: TaSpace.sm,
            runSpacing: TaSpace.sm,
            children: [
              for (final animal in shown)
                Semantics(
                  label: 'Brinco ${animal.visualTagNumber}',
                  excludeSemantics: true,
                  child: EarTag(
                    number: animal.visualTagNumber,
                    size: EarTagSize.small,
                  ),
                ),
            ],
          ),
          if (shown.length < tagged.length)
            Text('e mais ${tagged.length - shown.length}', style: t.titleLarge),
          if (untagged > 0) Text('Sem brinco: $untagged', style: t.titleLarge),
        ],
      ),
    );
  }
}

class _Note extends StatelessWidget {
  const _Note(this.icon, this.text, {this.alert = false});

  final IconData icon;
  final String text;
  final bool alert;

  @override
  Widget build(BuildContext context) {
    final color = alert ? TaColors.clay : TaColors.ink;
    return Container(
      margin: const EdgeInsets.only(bottom: TaSpace.sm),
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: alert ? TaColors.clayBg : TaColors.paper,
        borderRadius: const BorderRadius.all(TaRadius.rMd),
        border: Border.all(
          color: alert ? TaColors.clay : TaColors.line,
          width: 2,
        ),
      ),
      child: Row(
        children: [
          Icon(icon, size: 36, color: color),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: Text(
              text,
              style: Theme.of(
                context,
              ).textTheme.titleMedium!.copyWith(color: color),
            ),
          ),
        ],
      ),
    );
  }
}
