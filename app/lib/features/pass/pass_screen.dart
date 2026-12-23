import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show HapticFeedback;
import 'package:google_fonts/google_fonts.dart';
import 'package:uuid/uuid.dart';

import '../../core/hardware/rfid_hardware_capture.dart';
import '../../core/services.dart';
import '../../core/sync/outbox.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/brete_alerts.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';
import '../areas/move_screen.dart';
import '../home/home_actions.dart';
import '../vaccination/vaccination_screen.dart';
import '../weighing/weighing_screen.dart';

const _uuid = Uuid();

/// O que se faz com o animal enquanto ele está no brete.
enum PassService {
  weigh('Pesar', 'Pesados', TaIcons.scale),
  vaccinate('Vacinar', 'Vacinados', TaIcons.needle),
  move('Mudar pasto', 'Mudaram de pasto', TaIcons.fence),
  official('Número oficial', 'Número oficial', TaIcons.tag);

  const PassService(this.label, this.done, this.icon);
  final String label;

  /// Como aparece no resumo.
  final String done;
  final IconData icon;
}

UiAccess _homeAccess(String id) =>
    homeActionCatalog.firstWhere((action) => action.id == id).access;

/// Cada serviço segue a mesma regra da tela que o faz sozinho (Doc 7). Número
/// oficial: OPER, PROD e TECN, como mudar de pasto.
UiAccess passAccess(PassService service) => switch (service) {
  PassService.weigh => _homeAccess('weighing'),
  PassService.vaccinate => _homeAccess('vaccination'),
  PassService.move => moveAccess,
  PassService.official => _officialAccess,
};

/// Número oficial é do básico do rebanho: nenhum plano tira.
const _officialAccess = UiAccess(
  permissions: {'field.operate'},
  roles: {'OPER', 'PROD', 'TECN'},
  legacyRoles: {'OPER', 'PROD', 'TECN'},
);

/// Com letra enorme em tela pequena, a frase no rodapé não deixa a pergunta
/// nem o teclado caberem: fica só no corpo, que rola.
String? _footer(BuildContext context, String? reason) =>
    NumberPad.usableHeight(context) < 400 ? null : reason;

/// Uma passada no brete: escolhe os serviços e o que vale para todos uma vez,
/// depois é fila — qual animal, o que é dele, confirmar, próximo.
class PassScreen extends StatefulWidget {
  const PassScreen({super.key, this.services, this.product, this.animals});

  /// Já escolhidos por quem abriu: pula "O que vai fazer?".
  final Set<PassService>? services;

  /// Produto já escolhido: não se pergunta de novo.
  final VetProduct? product;

  /// Trabalha só com esta lista e mostra quantos faltam.
  final List<Animal>? animals;

  @override
  State<PassScreen> createState() => _PassScreenState();
}

class _PassScreenState extends State<PassScreen> {
  late final Set<PassService> _chosen = {...?widget.services};
  late VetProduct? _product = widget.product;
  String _dose = '';
  String? _route;
  String? _paddockId;
  final _lot = TextEditingController();

  /// Um lote de vacina e uma mudança de pasto por passada.
  final _vaccineBatch = _uuid.v7();
  final _moveBatch = _uuid.v7();

  bool _started = false;
  bool _decided = false;

  /// Quem já passou, mesmo sem nada a gravar.
  final _passed = <String>{};
  final _done = {for (final s in PassService.values) s: <String>{}};
  OutboxEntry? _last;
  String? _lastTag;
  String? _warning;
  int _round = 0;

  /// Animal que já passou, esperando a pessoa insistir.
  Animal? _again;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_decided) return;
    _decided = true;
    // Serviços dados e nada para configurar: direto para a fila.
    _started =
        widget.services != null &&
        _services.isNotEmpty &&
        !_services.contains(PassService.vaccinate) &&
        !_services.contains(PassService.move);
  }

  @override
  void dispose() {
    _lot.dispose();
    super.dispose();
  }

  /// O escolhido que a sessão pode fazer; o perfil nunca concede.
  Set<PassService> get _services {
    final auth = Services.of(context).auth;
    return {
      for (final s in PassService.values)
        if (_chosen.contains(s) && passAccess(s).allows(auth)) s,
    };
  }

  String get _doseText =>
      _dose.endsWith(',') ? _dose.substring(0, _dose.length - 1) : _dose;

  Paddock? get _destination => Services.of(
    context,
  ).herd.paddocks.where((p) => p.id == _paddockId).firstOrNull;

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final allowed = PassService.values
        .where((s) => passAccess(s).allows(services.auth))
        .toList();
    final nothing =
        allowed.isEmpty || (widget.services != null && _services.isEmpty);
    if (nothing) {
      return const GuidedPage(
        title: 'Passada',
        question: 'Seu acesso não faz esses serviços.',
        children: [],
      );
    }
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) =>
          _started ? _queue(services) : _setup(services, allowed),
    );
  }

  // ----- o que vale para a passada inteira -----

  Widget _setup(AppServices services, List<PassService> allowed) {
    final chosen = _services;
    final vaccinate = chosen.contains(PassService.vaccinate);
    final move = chosen.contains(PassService.move);
    return GuidedSteps(
      title: 'Passada',
      finishLabel: 'Começar',
      finishIcon: Icons.play_arrow,
      onFinish: () => setState(() => _started = true),
      steps: [
        if (widget.services == null) _servicesStep(allowed),
        if (vaccinate && widget.product == null) _productStep(services),
        if (vaccinate) ...[_doseStep(), _routeStep()],
        if (move) _paddockStep(services),
        if (vaccinate || move) _planStep(vaccinate: vaccinate, move: move),
      ],
    );
  }

  GuidedStep _servicesStep(List<PassService> allowed) => GuidedStep(
    question: 'O que vai fazer?',
    hint: 'Pode tocar em mais de um.',
    canAdvance: _services.isNotEmpty,
    blockedReason: _footer(context, 'Toque numa figura.'),
    builder: (_) => EqualHeightGrid(
      columnsFor: (_) => 2,
      children: [
        for (final service in allowed)
          GuidedPicture(
            key: ValueKey('pass-service-${service.name}'),
            icon: service.icon,
            label: service.label,
            selected: _chosen.contains(service),
            onTap: () => setState(() {
              if (!_chosen.remove(service)) _chosen.add(service);
            }),
          ),
      ],
    ),
  );

  GuidedStep _productStep(AppServices services) {
    final products = services.herd.vetProducts;
    return GuidedStep(
      question: 'O que vai dar?',
      canAdvance: _product != null,
      blockedReason: _footer(context, 'Toque no produto.'),
      builder: (_) => products.isEmpty
          ? const _Alert(noProductsText)
          : GuidedList(
              children: [
                for (final item in products)
                  VetProductCard(
                    key: ValueKey('pass-product-${item.code}'),
                    product: item,
                    selected: _product?.code == item.code,
                    onTap: () => setState(() => _product = item),
                  ),
              ],
            ),
    );
  }

  GuidedStep _doseStep() => GuidedStep(
    question: 'Quanto vai dar?',
    hint: 'Em cada animal.',
    canAdvance: (parsePadNumber(_dose) ?? 0) > 0,
    blockedReason: _footer(context, 'Digite a dose.'),
    builder: (_) => DoseEntry(
      value: _dose,
      onChanged: (value) => setState(() => _dose = value),
    ),
  );

  GuidedStep _routeStep() => GuidedStep(
    question: 'Por onde?',
    canAdvance: _route != null,
    blockedReason: _footer(context, 'Toque em um.'),
    builder: (context) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        GuidedList(
          spacing: TaSpace.sm,
          children: [
            for (final entry in vaccineRoutes.entries)
              GuidedChoice(
                key: ValueKey('pass-route-${entry.key}'),
                label: entry.value,
                selected: _route == entry.key,
                onTap: () => setState(() => _route = entry.key),
              ),
          ],
        ),
        // Lote do frasco é opcional: no Passo a passo não se pergunta.
        if (!UiProfileScope.styleOf(context).isGuided) ...[
          const SizedBox(height: TaSpace.md),
          TextField(
            controller: _lot,
            decoration: const InputDecoration(
              labelText: 'Lote do frasco (se tiver)',
            ),
          ),
        ],
      ],
    ),
  );

  GuidedStep _paddockStep(AppServices services) {
    final paddocks = services.herd.paddocks;
    return GuidedStep(
      question: 'Para qual pasto?',
      canAdvance: _destination != null,
      blockedReason: _footer(context, 'Toque no pasto.'),
      builder: (_) => paddocks.isEmpty
          ? const _Alert(
              'Nenhum pasto neste aparelho. Para criar pasto, use o site.',
            )
          : GuidedList(
              children: [
                for (final paddock in paddocks)
                  PaddockChoice(
                    key: ValueKey('pass-paddock-${paddock.id}'),
                    paddock: paddock,
                    services: services,
                    selected: _paddockId == paddock.id,
                    onTap: () => setState(() => _paddockId = paddock.id),
                  ),
              ],
            ),
    );
  }

  GuidedStep _planStep({required bool vaccinate, required bool move}) {
    final product = _product;
    final destination = _destination;
    final days = product?.withdrawalSlaughterDays ?? 0;
    final until = dateInWords(DateTime.now().add(Duration(days: days)));
    final route = vaccineRoutes[_route] ?? '';
    final complete =
        _services.isNotEmpty &&
        (!vaccinate ||
            (product != null &&
                (parsePadNumber(_dose) ?? 0) > 0 &&
                _route != null)) &&
        (!move || destination != null);
    return GuidedStep(
      question: 'Está certo?',
      speech: [
        _services.map((s) => s.label).join(', '),
        if (vaccinate)
          '${product?.name ?? ''}, $_doseText mililitros, '
              '${route.toLowerCase()}',
        if (vaccinate) days > 0 ? 'Carência até $until' : 'Sem carência',
        if (move) 'Para o pasto ${destination?.name ?? ''}',
      ].join('. '),
      canAdvance: complete,
      blockedReason: 'Volte e complete.',
      builder: (context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TaCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: TaSpace.md,
              children: [
                for (final service in _services)
                  _Line(service.icon, switch (service) {
                    PassService.vaccinate =>
                      '${product?.name ?? ''}\n$_doseText ml · $route',
                    PassService.move => 'Para ${destination?.name ?? ''}',
                    _ => service.label,
                  }),
              ],
            ),
          ),
          if (vaccinate) ...[
            const SizedBox(height: TaSpace.md),
            WithdrawalBox(days: days, until: until),
          ],
        ],
      ),
    );
  }

  // ----- a fila -----

  List<Animal>? _remaining(AppServices services) => widget.animals == null
      ? null
      : [
          for (final a in widget.animals!)
            if (!_passed.contains(a.animalId))
              if (services.herd.byId(a.animalId) ?? a case final current
                  when current.isOnFarm)
                current,
        ];

  Widget _queue(AppServices services) {
    final again = _again;
    if (again != null) return _repeat(again);

    final remaining = _remaining(services);
    final finished = remaining != null && remaining.isEmpty;
    final left = remaining == null || finished
        ? null
        : (remaining.length == 1
              ? 'Falta 1 animal.'
              : 'Faltam ${remaining.length} animais.');
    final count = _passed.length;
    final passed = count == 0
        ? null
        : '${count == 1 ? '1 passou' : '$count passaram'} · '
              'último $_lastTag';
    final question = finished ? 'Todos passaram.' : 'Qual animal?';
    // A fita vai no rodapé quando há altura; senão, junto do que rola.
    final roomy = NumberPad.usableHeight(context) >= 640;
    final tape = count == 0 ? null : _Tape(passed!, _last);
    final configurable =
        widget.services == null ||
        _services.contains(PassService.vaccinate) ||
        _services.contains(PassService.move);

    return PopScope(
      // Voltar com gente já passada mostra o resumo; sem ninguém, deixa
      // corrigir o que foi configurado.
      canPop: count == 0 && !configurable,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        if (_passed.isNotEmpty) {
          _finish();
        } else {
          setState(() => _started = false);
        }
      },
      child: Builder(
        builder: (context) => GuidedPage(
          title: 'Passada',
          question: question,
          hint: left,
          speech: [
            ?_warning,
            if (_lastTag != null) 'Brinco ${spokenTag(_lastTag!)} passou',
            ?left,
            question,
          ].join('. '),
          onBack: () => Navigator.of(context).maybePop(),
          footer: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (roomy && tape != null) ...[
                tape,
                const SizedBox(height: TaSpace.sm),
              ],
              FilledButton.icon(
                key: const ValueKey('pass-finish'),
                style: FilledButton.styleFrom(minimumSize: const Size(0, 64)),
                onPressed: _finish,
                icon: const Icon(Icons.check),
                label: const Text('Terminar'),
              ),
            ],
          ),
          children: [
            if (finished)
              Icon(Icons.check_circle, size: 120, color: TaColors.sage)
            else
              AnimalFinder(
                // Chave nova limpa o número para o próximo da fila.
                key: ValueKey('pass-finder-$_round'),
                warning: _warning,
                note: passed,
                onFound: _found,
              ),
            if (!roomy && tape != null) ...[
              const SizedBox(height: TaSpace.md),
              tape,
            ],
          ],
        ),
      ),
    );
  }

  Widget _repeat(Animal animal) {
    final tag = animal.visualTagNumber;
    void other() => setState(() {
      _again = null;
      _round++;
    });
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) other();
      },
      child: GuidedPage(
        title: 'Passada',
        question: 'Este já passou.',
        speech: 'Brinco ${spokenTag(tag)} já passou. Repetir?',
        onBack: other,
        footer: FilledButton.icon(
          key: const ValueKey('pass-other'),
          style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
          onPressed: other,
          icon: const Icon(Icons.arrow_forward),
          label: const Text('Outro animal'),
        ),
        children: [
          Center(
            child: EarTag(number: tag, size: EarTagSize.large),
          ),
          const SizedBox(height: TaSpace.lg),
          OutlinedButton.icon(
            key: const ValueKey('pass-repeat'),
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
            onPressed: () {
              setState(() => _again = null);
              _open(animal);
            },
            icon: const Icon(Icons.replay),
            label: const Text('Repetir este'),
          ),
        ],
      ),
    );
  }

  void _refuse(String why) {
    HapticFeedback.vibrate();
    // A mesma recusa de novo não muda o texto da tela: fala mesmo assim.
    if (_warning == why) Services.of(context).voice.announce(why);
    setState(() {
      _warning = why;
      _round++;
    });
  }

  void _found(Animal animal) {
    if (!(ModalRoute.of(context)?.isCurrent ?? true)) return;
    final tag = 'Brinco ${animal.visualTagNumber}';
    final list = widget.animals;
    if (list != null && !list.any((a) => a.animalId == animal.animalId)) {
      return _refuse('$tag não está nesta lista.');
    }
    if (_passed.contains(animal.animalId)) {
      HapticFeedback.vibrate();
      setState(() => _again = animal);
      return;
    }
    // Só vacinando brucelose, um macho não tem o que fazer aqui.
    if (_services.length == 1 &&
        _services.contains(PassService.vaccinate) &&
        brucellosisBlocksMale(_product, animal)) {
      return _refuse('$tag é macho. $maleBrucellosis');
    }
    _open(animal);
  }

  Future<void> _open(Animal animal) async {
    final chosen = _services;
    final result = await Navigator.of(context).push(
      MaterialPageRoute<_Recorded>(
        builder: (_) => _PassAnimal(
          animal: animal,
          services: chosen,
          product: _product,
          dose: _doseText,
          route: _route,
          lot: _lot.text.trim(),
          destination: chosen.contains(PassService.move) ? _destination : null,
          vaccineBatch: _vaccineBatch,
          moveBatch: _moveBatch,
        ),
      ),
    );
    if (!mounted) return;
    setState(() {
      _round++;
      _warning = null;
      if (result == null) return;
      _passed.add(animal.animalId);
      _lastTag = animal.visualTagNumber;
      _last = result.entry;
      for (final service in result.services) {
        _done[service]!.add(animal.animalId);
      }
    });
  }

  void _finish() {
    if (_passed.isEmpty) {
      Navigator.of(context).pop();
      return;
    }
    final services = Services.of(context);
    final count = _passed.length;
    final head = count == 1 ? '1 animal passou.' : '$count animais passaram.';
    final totals = [
      for (final s in PassService.values)
        if (_services.contains(s)) (s, _done[s]!.length),
    ];
    final again = widget.services;
    final product = widget.product;
    final rest = _remaining(services);
    // Lista toda passada: outra passada não teria quem passar.
    final listDone = rest != null && rest.isEmpty;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message: [
            head,
            for (final (service, total) in totals) '${service.done}: $total.',
          ].join(' '),
          picture: Wrap(
            alignment: WrapAlignment.center,
            spacing: TaSpace.lg,
            runSpacing: TaSpace.sm,
            children: [
              for (final (service, total) in totals)
                _Total(service: service, total: total),
            ],
          ),
          againLabel: listDone ? 'Voltar para a lista' : 'Nova passada',
          againIcon: listDone ? Icons.list : Icons.replay,
          onAgain: () => listDone
              ? Navigator.of(doneContext).pop()
              : Navigator.of(doneContext).pushReplacement(
                  MaterialPageRoute<void>(
                    builder: (_) => PassScreen(
                      services: again,
                      product: product,
                      animals: rest,
                    ),
                  ),
                ),
        ),
      ),
    );
  }
}

/// O que um animal deixou gravado; [entry] nulo quando não havia o que gravar.
class _Recorded {
  const _Recorded(this.services, this.entry);

  final Set<PassService> services;
  final OutboxEntry? entry;
}

/// As perguntas de um animal só: peso, número oficial e conferir.
class _PassAnimal extends StatefulWidget {
  const _PassAnimal({
    required this.animal,
    required this.services,
    required this.product,
    required this.dose,
    required this.route,
    required this.lot,
    required this.destination,
    required this.vaccineBatch,
    required this.moveBatch,
  });

  final Animal animal;
  final Set<PassService> services;
  final VetProduct? product;
  final String dose;
  final String? route;
  final String lot;
  final Paddock? destination;
  final String vaccineBatch;
  final String moveBatch;

  @override
  State<_PassAnimal> createState() => _PassAnimalState();
}

class _PassAnimalState extends State<_PassAnimal> {
  String _weight = '';
  String _official = '';
  bool _noOfficial = false;
  bool _saved = false;
  String? _failed;

  /// Como o animal chegou: gravar muda o rebanho e a tela não pode mudar de
  /// perguntas enquanto sai.
  late final AppServices _app = Services.of(context);
  late final Animal _animal =
      _app.herd.byId(widget.animal.animalId) ?? widget.animal;
  late final String? _knownOfficial = officialNumberOf(_animal, _app.outbox);
  late final bool _hadDose = hasBrucellosisDose(
    _animal,
    _app.herd,
    _app.outbox,
  );

  bool get _weighs => widget.services.contains(PassService.weigh);
  bool get _male => brucellosisBlocksMale(widget.product, _animal);
  bool get _vaccinates =>
      widget.services.contains(PassService.vaccinate) && !_male;
  bool get _moves =>
      widget.destination != null && _animal.paddockId != widget.destination!.id;
  bool get _asksOfficial =>
      widget.services.contains(PassService.official) && _knownOfficial == null;

  double? get _kg => parsePadNumber(_weight);

  Animal? get _officialOwner => _official.length == 15
      ? officialNumberOwner(_official, _animal, _app.herd, _app.outbox)
      : null;

  String? get _officialProblem {
    if (_noOfficial) return null;
    if (_official.isEmpty) return 'Digite os 15 números ou toque em Agora não.';
    final start = _official.length < 3 ? _official.length : 3;
    if (_official.substring(0, start) != '076'.substring(0, start)) {
      return 'O número oficial começa com 076.';
    }
    final missing = 15 - _official.length;
    if (missing > 0) {
      return missing == 1 ? 'Falta 1 número.' : 'Faltam $missing números.';
    }
    final owner = _officialOwner;
    return owner == null
        ? null
        : 'Esse número é do brinco ${owner.visualTagNumber}.';
  }

  /// O número novo que vai ser gravado agora.
  String? get _newOfficial =>
      _asksOfficial && !_noOfficial && _officialProblem == null
      ? _official
      : null;

  Set<PassService> get _recording => {
    if (_weighs) PassService.weigh,
    if (_vaccinates) PassService.vaccinate,
    if (_moves) PassService.move,
    if (_newOfficial != null) PassService.official,
  };

  List<String> get _alerts {
    final product = widget.product;
    final vaccine = widget.services.contains(PassService.vaccinate);
    final until = _animal.withdrawalUntil;
    final birth = _animal.birthDate;
    final brucellosis = product?.target == brucellosisTarget && _vaccinates;
    final today = DateTime.now();
    return [
      if (_animal.inWithdrawal) 'Em carência até ${dateInWords(until!)}.',
      if (vaccine && _male) '$maleBrucellosis Não vai vacinar.',
      if (brucellosis && _hadDose) 'Já tem vacina de brucelose anotada.',
      if (brucellosis && birth != null && !inBrucellosisAge(birth, today))
        'Fora da idade de 3 a 8 meses. Confira com o veterinário.',
      if (widget.destination != null && !_moves)
        'Já está em ${widget.destination!.name}.',
    ];
  }

  /// A carência, primeira da lista, aparece em vermelho cheio.
  List<Widget> _alertBoxes(List<String> alerts) => [
    if (_animal.inWithdrawal) WithdrawalAlert(_animal),
    for (final alert in alerts.skip(_animal.inWithdrawal ? 1 : 0))
      _Alert(alert),
  ];

  @override
  Widget build(BuildContext context) {
    final tag = _animal.visualTagNumber;
    final spoken = 'Brinco ${spokenTag(tag)}';
    final alerts = _alerts;
    final kg = _kg;
    final recording = _recording;
    return GuidedSteps(
      title: 'Passada',
      finishLabel: recording.isEmpty ? 'Próximo animal' : 'Confirmar',
      finishIcon: Icons.check,
      onFinish: _confirm,
      steps: [
        if (_weighs)
          GuidedStep(
            question: 'Quanto pesou?',
            speech: [
              spoken,
              ...alerts,
              'Quanto pesou? Digite o número da balança',
            ].join('. '),
            canAdvance: weightProblem(kg) == null,
            blockedReason: _footer(context, weightProblem(kg)),
            builder: (_) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // A carência vai dentro do `WeightEntry`, junto do número.
                for (final alert in alerts.skip(_animal.inWithdrawal ? 1 : 0))
                  _Alert(alert),
                // Sem a frase no rodapé, o número errado se explica aqui.
                if (_footer(context, weightProblem(kg)) == null &&
                    _weight.isNotEmpty &&
                    weightProblem(kg) != null)
                  _Alert(weightProblem(kg)!),
                WeightEntry(
                  animal: _animal,
                  value: _weight,
                  onChanged: (value) => setState(() => _weight = value),
                ),
              ],
            ),
          ),
        if (_asksOfficial)
          GuidedStep(
            question: 'Número oficial?',
            speech:
                '$spoken. Número oficial. Passe o leitor no brinco oficial '
                'ou digite os 15 números',
            canAdvance: _officialProblem == null,
            // O motivo já aparece junto do número; no rodapé seria repetido.
            builder: (_) => _OfficialEntry(
              value: _official,
              skipped: _noOfficial,
              status: _noOfficial
                  ? 'Fica sem número por agora.'
                  : (_official.isEmpty ? 'Faltam 15 números.' : null) ??
                        _officialProblem ??
                        'Número completo.',
              onChanged: (value) => setState(() {
                _official = value;
                _noOfficial = false;
              }),
              onSkip: () => setState(() {
                _noOfficial = !_noOfficial;
                _official = '';
              }),
              services: _app,
              animal: _animal,
            ),
          ),
        _checkStep(spoken, alerts, recording),
      ],
    );
  }

  GuidedStep _checkStep(
    String spoken,
    List<String> alerts,
    Set<PassService> recording,
  ) {
    final product = widget.product;
    final kg = _kg;
    final suspect = _weighs && isSuspectWeight(kg, _animal);
    final route = vaccineRoutes[widget.route] ?? '';
    final destination = widget.destination;
    final number =
        _newOfficial ??
        (widget.services.contains(PassService.official)
            ? _knownOfficial
            : null);
    final complete =
        (!_weighs || weightProblem(kg) == null) &&
        (!_asksOfficial || _officialProblem == null);
    return GuidedStep(
      question: recording.isEmpty ? 'Nada para gravar.' : 'Está certo?',
      speech: [
        ?_failed,
        spoken,
        ...alerts,
        if (_weighs && kg != null)
          '${formatKg(kg).replaceAll(',', ' vírgula ')} quilos',
        if (suspect) 'Atenção: muito diferente da última vez',
        if (_vaccinates)
          'Vacinar com ${product?.name}, ${widget.dose} mililitros, '
              '${route.toLowerCase()}',
        if (_moves) 'Vai para ${destination!.name}',
        if (number != null) 'Número oficial ${spokenTag(number)}',
      ].join('. '),
      canAdvance: complete,
      blockedReason: 'Volte e complete.',
      builder: (context) {
        final t = Theme.of(context).textTheme;
        return GuidedSplit(
          lead: [
            Center(
              child: EarTag(
                number: _animal.visualTagNumber,
                size: EarTagSize.large,
              ),
            ),
            const SizedBox(height: TaSpace.md),
            if (_failed != null) _Alert(_failed!),
            ..._alertBoxes(alerts),
            if (suspect)
              _Alert(
                kg! > _animal.lastWeightKg
                    ? 'Muito mais pesado que da última vez. Confira.'
                    : 'Muito mais leve que da última vez. Confira.',
              ),
          ],
          body: [
            if (_weighs && kg != null)
              WeightTrend(kg: kg, lastKg: _animal.lastWeightKg),
            if (recording.isNotEmpty || number != null)
              TaCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: TaSpace.md,
                  children: [
                    if (_weighs && kg != null)
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          '${formatKg(kg)} kg',
                          textScaler: TextScaler.noScaling,
                          style: t.displayLarge!.copyWith(
                            fontSize: 72,
                            color: suspect ? TaColors.clay : TaColors.ink,
                          ),
                        ),
                      ),
                    if (_vaccinates)
                      _Line(
                        TaIcons.needle,
                        '${product?.name}\n${widget.dose} ml · $route',
                      ),
                    if (_moves) _Line(TaIcons.fence, destination!.name),
                    if (number != null)
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const _Line(TaIcons.tag, 'Número oficial'),
                          _OfficialNumber(number),
                        ],
                      ),
                  ],
                ),
              ),
          ],
        );
      },
    );
  }

  void _confirm() {
    // Evento não se apaga: toque repetido não pode gravar duas vezes.
    if (_saved) return;
    _saved = true;
    final current = _app.herd.byId(_animal.animalId) ?? _animal;
    if (!current.isOnFarm) {
      setState(() {
        _saved = false;
        _failed = 'Este animal saiu da fazenda. Nada foi gravado.';
      });
      return;
    }
    final recording = _recording;
    final number = _newOfficial;
    final OutboxEntry? entry;
    try {
      entry = recordFieldEvents(_app, [
        if (_weighs) weighingEvent(_animal, _kg!),
        if (_vaccinates)
          vaccinationEvent(
            _animal,
            widget.product!,
            dose: widget.dose,
            route: widget.route,
            batchId: widget.vaccineBatch,
            lot: widget.lot,
          ),
        if (_moves)
          paddockEvent(_animal, widget.destination!, widget.moveBatch),
        if (number != null) officialNumberEvent(_animal, number),
      ]).lastOrNull;
    } catch (_) {
      setState(() {
        _saved = false;
        _failed = 'Não gravou. Toque em Confirmar de novo.';
      });
      return;
    }
    HapticFeedback.mediumImpact();
    if (entry != null) unawaited(_app.sync.sync());
    Navigator.of(context).pop(_Recorded(recording, entry));
  }
}

/// Os 15 algarismos em grupos, para conferir com o brinco na mão.
String groupOfficial(String digits) => [
  if (digits.isNotEmpty)
    digits.substring(0, digits.length < 3 ? digits.length : 3),
  for (var i = 3; i < digits.length; i += 4)
    digits.substring(i, i + 4 < digits.length ? i + 4 : digits.length),
].join(' ');

class _OfficialNumber extends StatelessWidget {
  const _OfficialNumber(this.digits);

  final String digits;

  @override
  Widget build(BuildContext context) => Wrap(
    alignment: WrapAlignment.center,
    spacing: TaSpace.md,
    children: [
      for (final group
          in digits.isEmpty ? ['–'] : groupOfficial(digits).split(' '))
        Text(
          group,
          // Já é grande; ampliado, empurraria o teclado para fora da tela.
          textScaler: TextScaler.noScaling,
          style: GoogleFonts.splineSansMono(
            fontSize: 30,
            fontWeight: FontWeight.w700,
            color: TaColors.ink,
          ),
        ),
    ],
  );
}

/// Número oficial pelo leitor, quando o chip traz o próprio número, ou pelo
/// teclado. "Agora não" é a saída do animal sem brinco oficial.
class _OfficialEntry extends StatefulWidget {
  const _OfficialEntry({
    required this.value,
    required this.skipped,
    required this.status,
    required this.onChanged,
    required this.onSkip,
    required this.services,
    required this.animal,
  });

  final String value;
  final bool skipped;
  final String status;
  final ValueChanged<String> onChanged;
  final VoidCallback onSkip;
  final AppServices services;
  final Animal animal;

  @override
  State<_OfficialEntry> createState() => _OfficialEntryState();
}

class _OfficialEntryState extends State<_OfficialEntry>
    with RfidHardwareCapture<_OfficialEntry> {
  String? _refused;

  @override
  void initState() {
    super.initState();
    requestRfidFocus();
  }

  @override
  void dispose() {
    disposeRfidCapture();
    super.dispose();
  }

  @override
  bool get rfidCapturePaused => !(ModalRoute.of(context)?.isCurrent ?? true);

  @override
  void onRfidScan(String code) {
    final digits = code.replaceAll(' ', '');
    final other = widget.services.herd.byRfid(digits);
    final refused = other != null && other.animalId != widget.animal.animalId
        ? 'Esse chip é do brinco ${other.visualTagNumber}.'
        : officialNumberFormat.hasMatch(digits)
        ? null
        : 'Esse chip não traz o número oficial. Digite.';
    setState(() => _refused = refused);
    if (refused != null) {
      HapticFeedback.vibrate();
      return;
    }
    HapticFeedback.heavyImpact();
    widget.onChanged(digits);
  }

  /// Quanto falta (ou o que está errado) e a saída "Agora não": lado a lado,
  /// ou um embaixo do outro quando a letra é enorme.
  Widget _statusAndSkip(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final status = Semantics(
      liveRegion: true,
      child: Text(
        _refused ?? widget.status,
        style: t.titleMedium!.copyWith(
          color: _refused == null ? TaColors.ink : TaColors.clay,
        ),
      ),
    );
    final skip = OutlinedButton(
      key: const ValueKey('pass-official-skip'),
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, 64),
        backgroundColor: widget.skipped ? TaColors.tagYellow : null,
        foregroundColor: widget.skipped ? TaColors.stamp : null,
      ),
      onPressed: () {
        setState(() => _refused = null);
        widget.onSkip();
      },
      child: const Text('Agora não', textAlign: TextAlign.center),
    );
    if (NumberPad.usableHeight(context) < 400) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: TaSpace.xs,
        children: [status, skip],
      );
    }
    return Row(
      children: [
        Expanded(child: status),
        const SizedBox(width: TaSpace.sm),
        Expanded(child: skip),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return Focus(
      focusNode: rfidFocusNode,
      autofocus: true,
      onKeyEvent: onRfidKeyEvent,
      child: GuidedSplit(
        lead: [
          Container(
            padding: const EdgeInsets.all(TaSpace.sm),
            decoration: BoxDecoration(
              color: TaColors.paper,
              borderRadius: const BorderRadius.all(TaRadius.rLg),
              border: Border.all(
                color: widget.value.isEmpty
                    ? TaColors.edge
                    : TaColors.tagYellow,
                width: 3,
              ),
            ),
            child: _OfficialNumber(widget.value),
          ),
          const SizedBox(height: TaSpace.xs),
          _statusAndSkip(context),
          const SizedBox(height: TaSpace.xs),
        ],
        body: [
          NumberPad(
            value: widget.value,
            maxLength: 15,
            compact: true,
            onChanged: (value) {
              setState(() => _refused = null);
              widget.onChanged(value);
            },
          ),
        ],
      ),
    );
  }
}

/// Quantos passaram, o último e se o registro dele já subiu.
class _Tape extends StatelessWidget {
  const _Tape(this.text, this.last);

  final String text;
  final OutboxEntry? last;

  @override
  Widget build(BuildContext context) => StreamBuilder<void>(
    stream: Services.of(context).outbox.changes,
    builder: (context, _) => Wrap(
      key: const ValueKey('pass-tape'),
      spacing: TaSpace.md,
      runSpacing: TaSpace.xs,
      alignment: WrapAlignment.center,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Text(text, style: Theme.of(context).textTheme.titleMedium),
        if (last != null) SyncBadge(last!.state, compact: true),
      ],
    ),
  );
}

class _Total extends StatelessWidget {
  const _Total({required this.service, required this.total});

  final PassService service;
  final int total;

  @override
  Widget build(BuildContext context) => Semantics(
    label: '${service.done}: $total',
    excludeSemantics: true,
    child: Column(
      key: ValueKey('pass-total-${service.name}'),
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(service.icon, size: 48, color: TaColors.pastureInk),
        Text('$total', style: Theme.of(context).textTheme.displayMedium),
      ],
    ),
  );
}

class _Line extends StatelessWidget {
  const _Line(this.icon, this.text);

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Icon(icon, size: 40, color: TaColors.pastureInk),
      const SizedBox(width: TaSpace.md),
      Expanded(
        child: Text(text, style: Theme.of(context).textTheme.titleLarge),
      ),
    ],
  );
}

class _Alert extends StatelessWidget {
  const _Alert(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Container(
      margin: const EdgeInsets.only(bottom: TaSpace.sm),
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: TaColors.clayBg,
        borderRadius: const BorderRadius.all(TaRadius.rMd),
        border: Border.all(color: TaColors.clay, width: 2),
      ),
      child: Row(
        children: [
          Icon(Icons.warning_amber_rounded, size: 34, color: TaColors.clay),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: Text(
              text,
              style: Theme.of(
                context,
              ).textTheme.titleMedium!.copyWith(color: TaColors.clay),
            ),
          ),
        ],
      ),
    ),
  );
}
