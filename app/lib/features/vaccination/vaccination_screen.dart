import 'package:flutter/material.dart';
import 'package:uuid/uuid.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../../domain/models.dart';

const _uuid = Uuid();

/// Vacinação de campo: seleciona produto + animais e cria um evento por
/// animal. O lote comum permite auditar uma aplicação coletiva sem transformar
/// o lote em um falso sujeito do histórico individual.
class VaccinationScreen extends StatefulWidget {
  const VaccinationScreen({super.key, this.initialAnimal});

  final Animal? initialAnimal;

  @override
  State<VaccinationScreen> createState() => _VaccinationScreenState();
}

class _VaccinationScreenState extends State<VaccinationScreen> {
  VetProduct? product;
  final doseController = TextEditingController(text: '5 ml');
  final batchController = TextEditingController();
  String route = 'SC';
  final selected = <String>{};

  @override
  void initState() {
    super.initState();
    if (widget.initialAnimal != null) selected.add(widget.initialAnimal!.animalId);
  }

  @override
  void dispose() {
    doseController.dispose();
    batchController.dispose();
    super.dispose();
  }

  // Via em palavras para o Passo a passo; o código vai no evento igual.
  static const _routeWords = {
    'SC': 'Embaixo da pele',
    'IM': 'No músculo',
    'IV': 'Na veia',
    'ORAL': 'Pela boca',
    'POUR_ON': 'No lombo',
  };

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    if (UiProfileScope.styleOf(context).isGuided) {
      return ListenableBuilder(
        listenable: services.herd,
        builder: (context, _) => _buildGuided(context, services),
      );
    }
    final t = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: const Text('Vacinação'), backgroundColor: TaColors.pasture,
          foregroundColor: TaColors.paperInk),
      body: ListenableBuilder(
        listenable: services.herd,
        builder: (context, _) => ListView(
          padding: const EdgeInsets.all(TaSpace.md),
          children: [
            Text('Registrar aplicação', style: t.displayMedium),
            Text('Um evento rastreável para cada animal selecionado.', style: t.bodySmall),
            const SizedBox(height: TaSpace.lg),
            const SectionLabel('Produto do catálogo'),
            const SizedBox(height: TaSpace.sm),
            if (services.herd.vetProducts.isEmpty)
              TaCard(child: Row(children: [
                Icon(Icons.cloud_off_outlined, color: TaColors.inkSoft),
                const SizedBox(width: TaSpace.sm),
                Expanded(child: Text('Catálogo indisponível. Sincronize quando houver conexão.', style: t.bodyMedium)),
              ]))
            else
              DropdownButtonFormField<VetProduct>(
                initialValue: product,
                decoration: const InputDecoration(labelText: 'Vacina ou medicamento'),
                items: services.herd.vetProducts.map((item) => DropdownMenuItem(
                  value: item,
                  child: Text(item.name),
                )).toList(),
                onChanged: (value) => setState(() => product = value),
              ),
            if (product != null)
              Padding(
                padding: const EdgeInsets.only(top: TaSpace.sm),
                child: Text(product!.withdrawalLabel, style: t.bodySmall!.copyWith(color: product!.withdrawalSlaughterDays > 0 ? TaColors.clay : TaColors.sage)),
              ),
            const SizedBox(height: TaSpace.md),
            Row(children: [
              Expanded(child: TextField(controller: doseController, decoration: const InputDecoration(labelText: 'Dose'))),
              const SizedBox(width: TaSpace.sm),
              Expanded(child: DropdownButtonFormField<String>(
                initialValue: route,
                decoration: const InputDecoration(labelText: 'Via'),
                items: const ['SC', 'IM', 'IV', 'ORAL', 'POUR_ON'].map((item) => DropdownMenuItem(value: item, child: Text(item))).toList(),
                onChanged: (value) => setState(() => route = value ?? route),
              )),
            ]),
            const SizedBox(height: TaSpace.md),
            TextField(controller: batchController, decoration: const InputDecoration(labelText: 'Lote do frasco (opcional)')),
            const SizedBox(height: TaSpace.lg),
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              const SectionLabel('Animais presentes'),
              Text('${selected.length} selecionado(s)', style: t.labelMedium),
            ]),
            const SizedBox(height: TaSpace.sm),
            if (services.herd.animals.isEmpty)
              const TaCard(child: Text('Nenhum animal no aparelho. Faça uma sincronização inicial.'))
            else
              for (final animal in services.herd.animals) _AnimalChoice(
                animal: animal,
                selected: selected.contains(animal.animalId),
                onTap: () => setState(() {
                  if (!selected.add(animal.animalId)) selected.remove(animal.animalId);
                }),
              ),
            const SizedBox(height: TaSpace.lg),
            FilledButton.icon(
              onPressed: product == null || selected.isEmpty ? null : () => _enqueue(services),
              icon: const Icon(Icons.vaccines_outlined),
              label: Text(selected.length > 1 ? 'Registrar ${selected.length} aplicações' : 'Registrar aplicação'),
            ),
            const SizedBox(height: TaSpace.sm),
            Text('Sem conexão? O registro fica seguro na fila local e sobe depois.', style: t.bodySmall, textAlign: TextAlign.center),
          ],
        ),
      ),
    );
  }

  /// Mesmo formulário em quatro perguntas: produto, dose e via, animais e
  /// conferência. O evento sai do mesmo [_enqueue].
  Widget _buildGuided(BuildContext context, AppServices services) {
    final t = Theme.of(context).textTheme;
    final products = services.herd.vetProducts;
    final animals = services.herd.animals;
    final chosen = product;
    final count = selected.length;

    return GuidedSteps(
      title: 'Vacinar',
      finishLabel: count > 1 ? 'Vacinar $count animais' : 'Vacinar',
      finishIcon: Icons.vaccines_outlined,
      onFinish: () => _enqueue(services),
      steps: [
        GuidedStep(
          question: 'Qual vacina ou remédio?',
          canAdvance: chosen != null,
          blockedReason: 'Toque no produto para continuar.',
          builder: (_) => products.isEmpty
              ? TaCard(
                  child: Row(children: [
                    Icon(Icons.cloud_off_outlined, color: TaColors.inkSoft, size: TaMetrics.icon),
                    const SizedBox(width: TaSpace.sm),
                    Expanded(child: Text('Catálogo indisponível. Sincronize quando houver conexão.', style: t.bodyLarge)),
                  ]),
                )
              : Column(children: [
                  for (final item in products) ...[
                    GuidedChoice(
                      key: ValueKey('vac-product-${item.code}'),
                      label: item.name,
                      detail: item.withdrawalLabel,
                      detailAlert: item.withdrawalSlaughterDays > 0,
                      selected: chosen?.code == item.code,
                      onTap: () => setState(() => product = item),
                    ),
                    const SizedBox(height: TaSpace.md),
                  ],
                ]),
        ),
        GuidedStep(
          question: 'Quanto e por onde?',
          hint: 'Dose de cada animal e como vai aplicar.',
          canAdvance: doseController.text.trim().isNotEmpty,
          blockedReason: 'Escreva a dose para continuar.',
          builder: (_) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            TextField(
              key: const ValueKey('vac-dose'),
              controller: doseController,
              style: t.headlineMedium,
              decoration: const InputDecoration(labelText: 'Dose'),
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: TaSpace.lg),
            for (final entry in _routeWords.entries) ...[
              GuidedChoice(
                label: entry.value,
                detail: entry.key,
                selected: route == entry.key,
                onTap: () => setState(() => route = entry.key),
              ),
              const SizedBox(height: TaSpace.sm),
            ],
            const SizedBox(height: TaSpace.sm),
            TextField(controller: batchController, decoration: const InputDecoration(labelText: 'Lote do frasco (se tiver)')),
          ]),
        ),
        GuidedStep(
          question: 'Em quais animais?',
          hint: count == 0 ? 'Toque em cada animal que vai receber.' : (count == 1 ? '1 animal escolhido.' : '$count animais escolhidos.'),
          canAdvance: count > 0,
          blockedReason: 'Escolha pelo menos um animal.',
          builder: (_) => animals.isEmpty
              ? TaCard(child: Text('Nenhum animal no aparelho. Faça uma sincronização inicial.', style: t.bodyLarge))
              : Column(children: [
                  for (final animal in animals) ...[
                    GuidedChoice(
                      key: ValueKey('vac-animal-${animal.animalId}'),
                      multiple: true,
                      label: 'Brinco ${animal.visualTagNumber}',
                      detail: animal.status == LifecycleStatus.quarantined
                          ? 'Em carência · ${animal.shortDescription}'
                          : animal.shortDescription,
                      detailAlert: animal.status == LifecycleStatus.quarantined,
                      selected: selected.contains(animal.animalId),
                      onTap: () => setState(() {
                        if (!selected.add(animal.animalId)) selected.remove(animal.animalId);
                      }),
                    ),
                    const SizedBox(height: TaSpace.sm),
                  ],
                ]),
        ),
        GuidedStep(
          question: 'Está certo?',
          builder: (_) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            TaCard(
              padding: const EdgeInsets.all(TaSpace.lg),
              child: Text(
                '${count == 1 ? 'Vacinar 1 animal' : 'Vacinar $count animais'} com '
                '${chosen?.name ?? '—'}, ${doseController.text.trim()}, '
                '${(_routeWords[route] ?? route).toLowerCase()}.',
                style: t.headlineMedium!.copyWith(height: 1.3),
              ),
            ),
            if (chosen != null) ...[
              const SizedBox(height: TaSpace.md),
              Container(
                padding: const EdgeInsets.all(TaSpace.md),
                decoration: BoxDecoration(
                  color: chosen.withdrawalSlaughterDays > 0 ? TaColors.clayBg : TaColors.sageBg,
                  borderRadius: const BorderRadius.all(TaRadius.rLg),
                  border: Border.all(
                    color: chosen.withdrawalSlaughterDays > 0 ? TaColors.clay : TaColors.sage,
                    width: 2,
                  ),
                ),
                child: Row(children: [
                  Icon(
                    chosen.withdrawalSlaughterDays > 0 ? Icons.timer_outlined : Icons.check_circle_outline,
                    size: 40,
                    color: chosen.withdrawalSlaughterDays > 0 ? TaColors.clay : TaColors.sage,
                  ),
                  const SizedBox(width: TaSpace.md),
                  Expanded(
                    child: Text(
                      chosen.withdrawalLabel,
                      style: t.titleMedium!.copyWith(
                        color: chosen.withdrawalSlaughterDays > 0 ? TaColors.clay : TaColors.sage,
                      ),
                    ),
                  ),
                ]),
              ),
            ],
            const SizedBox(height: TaSpace.md),
            Text('Sem internet? Fica guardado no aparelho e sobe depois.', style: t.bodyMedium),
          ]),
        ),
      ],
    );
  }

  void _enqueue(AppServices services) {
    final batchId = _uuid.v7();
    for (final animalId in selected) {
      final animal = services.herd.byId(animalId);
      if (animal == null || product == null) continue;
      services.outbox.enqueue(
        kind: EventKind.vaccination,
        subjectId: animal.animalId,
        animalId: animal.animalId,
        subjectLabel: 'Brinco ${animal.visualTagNumber}',
        payload: {
          'productRef': product!.code,
          'dosage': doseController.text.trim(),
          'route': route,
          'batchNumber': batchController.text.trim().isEmpty ? null : batchController.text.trim(),
          'batchId': batchId,
        },
      );
    }
    if (UiProfileScope.styleOf(context).isGuided) {
      // Passo a passo: confirmação em tela fixa, e "Vacinar outro" já abre o
      // próximo formulário — no brete a fila não espera.
      final count = selected.length;
      Navigator.of(context).pushReplacement(MaterialPageRoute(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message: count == 1
              ? '1 vacina registrada. Sobe sozinha quando tiver internet.'
              : '$count vacinas registradas. Sobem sozinhas quando tiver internet.',
          againLabel: 'Vacinar outro',
          againIcon: Icons.vaccines_outlined,
          onAgain: () => Navigator.of(doneContext).pushReplacement(
            MaterialPageRoute(builder: (_) => const VaccinationScreen()),
          ),
        ),
      ));
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${selected.length} aplicação(ões) na fila de envio')));
    Navigator.of(context).pop();
  }
}

class _AnimalChoice extends StatelessWidget {
  const _AnimalChoice({required this.animal, required this.selected, required this.onTap});
  final Animal animal;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: TaSpace.sm),
    child: TaCard(onTap: onTap, padding: const EdgeInsets.symmetric(horizontal: TaSpace.sm, vertical: 4), child: Row(children: [
      Checkbox(value: selected, onChanged: (_) => onTap()),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Brinco ${animal.visualTagNumber}', style: Theme.of(context).textTheme.titleMedium),
        Text(animal.shortDescription, style: Theme.of(context).textTheme.bodySmall),
      ])),
      if (animal.status == LifecycleStatus.quarantined) Icon(Icons.warning_amber_rounded, color: TaColors.clay),
    ])),
  );
}
