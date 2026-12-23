import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/services.dart';
import '../../core/sync/outbox.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/brete_alerts.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';
import '../vaccination/vaccination_screen.dart' show dateInWords;

/// Faixa plausível que a API aceita (`events.service.ts`, Doc 5 §4.3).
const _minKg = 15.0;
const _maxKg = 1500.0;

/// UC-02 — pesagem em brete: qual animal, quanto pesou, está certo. O peso é
/// sempre o que a pessoa leu na balança e digitou; o app não mede nada.
class WeighingScreen extends StatefulWidget {
  const WeighingScreen({super.key, this.animal});

  /// Vindo da ficha: pula a escolha e já pergunta o peso.
  final Animal? animal;

  @override
  State<WeighingScreen> createState() => _WeighingScreenState();
}

class _WeighingScreenState extends State<WeighingScreen> {
  final _session = <OutboxEntry>[];

  @override
  Widget build(BuildContext context) {
    final given = widget.animal;
    if (given == null) return _FindAnimal(session: _session);
    final current = Services.of(context).herd.byId(given.animalId) ?? given;
    if (!current.isOnFarm) {
      return _FindAnimal(session: _session, blocked: current);
    }
    return _WeighAnimal(
      animal: current,
      session: _session,
      // Não há busca por baixo desta tela: "Pesar outro" abre uma.
      onAgain: (doneContext) => Navigator.of(doneContext).pushReplacement(
        MaterialPageRoute<void>(builder: (_) => _FindAnimal(session: _session)),
      ),
    );
  }
}

class _FindAnimal extends StatefulWidget {
  const _FindAnimal({required this.session, this.blocked});

  /// Pesagens gravadas desde que a tela abriu, mais recente primeiro.
  final List<OutboxEntry> session;

  /// Animal pedido pela ficha que não pode ser manejado (R14).
  final Animal? blocked;

  @override
  State<_FindAnimal> createState() => _FindAnimalState();
}

class _FindAnimalState extends State<_FindAnimal> {
  Future<void> _weigh(Animal animal) async {
    if (!(ModalRoute.of(context)?.isCurrent ?? true)) return;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => _WeighAnimal(
          animal: animal,
          session: widget.session,
          onAgain: (doneContext) => Navigator.of(doneContext).pop(),
        ),
      ),
    );
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    // Depois de pesar outro, o aviso do animal da ficha já não vale.
    final blocked = widget.session.isEmpty ? widget.blocked : null;
    return GuidedPage(
      title: 'Pesar',
      question: 'Qual animal?',
      speech: blocked == null
          ? 'Qual animal? Passe o leitor no brinco ou digite o número.'
          : '${_whyNotHere(blocked)} Escolha outro animal.',
      footer: widget.session.isEmpty
          ? null
          : _SessionTape(entries: widget.session),
      children: [
        if (blocked != null) ...[
          _Alert(_whyNotHere(blocked)),
          const SizedBox(height: TaSpace.md),
        ],
        // A chave limpa o número digitado depois de cada pesagem.
        AnimalFinder(key: ValueKey(widget.session.length), onFound: _weigh),
      ],
    );
  }
}

class _WeighAnimal extends StatefulWidget {
  const _WeighAnimal({
    required this.animal,
    required this.session,
    required this.onAgain,
  });

  final Animal animal;
  final List<OutboxEntry> session;
  final void Function(BuildContext doneContext) onAgain;

  @override
  State<_WeighAnimal> createState() => _WeighAnimalState();
}

class _WeighAnimalState extends State<_WeighAnimal> {
  String _typed = '';
  bool _saved = false;

  double? get _kg => parsePadNumber(_typed);

  String? _problem(Animal animal) =>
      animal.isOnFarm ? weightProblem(_kg) : _whyNotHere(animal);

  bool _suspect(Animal animal) => isSuspectWeight(_kg, animal);

  void _save() {
    final services = Services.of(context);
    final animal = services.herd.byId(widget.animal.animalId) ?? widget.animal;
    // Evento não se apaga: toque repetido não pode virar segunda pesagem.
    if (_saved || _problem(animal) != null) return;
    _saved = true;
    final kg = _kg!;
    final suspect = _suspect(animal);
    // Antes de gravar: o efeito local troca o último peso pelo de agora.
    final before = animal.lastWeightKg;

    final entry = recordFieldEvents(services, [
      weighingEvent(animal, kg),
    ]).single;
    widget.session.insert(0, entry);
    HapticFeedback.mediumImpact();

    final count = widget.session.length;
    final onAgain = widget.onAgain;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          alarm: animal.inWithdrawal,
          message: [
            'Brinco ${animal.visualTagNumber}: ${formatKg(kg)} kg.',
            if (animal.inWithdrawal) _withdrawalPhrase(animal),
            if (weightTrend(kg, before) case final trend?) '$trend.',
            if (suspect) 'Muito diferente da última vez.',
            count == 1 ? '1 pesado agora.' : '$count pesados agora.',
          ].join(' '),
          picture: Column(
            children: [
              if (animal.inWithdrawal) WithdrawalAlert(animal, large: true),
              WeightTrend(kg: kg, lastKg: before),
              EarTag(number: animal.visualTagNumber),
            ],
          ),
          againLabel: 'Pesar outro',
          againIcon: TaIcons.scale,
          onAgain: () => onAgain(doneContext),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final herd = Services.of(context).herd;
    return ListenableBuilder(
      listenable: herd,
      builder: (context, _) {
        final animal = herd.byId(widget.animal.animalId) ?? widget.animal;
        final problem = _problem(animal);
        final spokenTag = animal.visualTagNumber.split('').join(' ');
        final kg = _kg;
        return GuidedSteps(
          title: 'Pesar',
          finishLabel: 'Gravar peso',
          finishIcon: Icons.check,
          onFinish: _save,
          steps: [
            GuidedStep(
              question: 'Quanto pesou?',
              // Fixo: com o número digitado, a voz falaria a cada tecla.
              speech: [
                'Brinco $spokenTag',
                if (animal.inWithdrawal) _withdrawalPhrase(animal),
                'Quanto pesou? Digite o número da balança.',
              ].join('. '),
              canAdvance: problem == null,
              blockedReason: problem,
              builder: (context) => WeightEntry(
                animal: animal,
                value: _typed,
                onChanged: (value) => setState(() => _typed = value),
              ),
            ),
            GuidedStep(
              question: 'Está certo?',
              speech: [
                'Brinco $spokenTag',
                if (kg != null)
                  '${formatKg(kg).replaceAll(',', ' vírgula ')} quilos',
                if (animal.inWithdrawal) _withdrawalPhrase(animal),
                if (_suspect(animal)) 'Atenção: muito diferente da última vez',
              ].join('. '),
              canAdvance: problem == null,
              blockedReason: problem,
              builder: (context) => _checkStep(context, animal),
            ),
          ],
        );
      },
    );
  }

  Widget _checkStep(BuildContext context, Animal animal) {
    final t = Theme.of(context).textTheme;
    final kg = _kg;
    final suspect = _suspect(animal);
    return GuidedSplit(
      lead: [
        if (animal.inWithdrawal) WithdrawalAlert(animal),
        if (suspect) ...[
          _Alert(
            (kg! > animal.lastWeightKg)
                ? 'Muito mais pesado que da última vez. Confira.'
                : 'Muito mais leve que da última vez. Confira.',
          ),
          const SizedBox(height: TaSpace.md),
        ],
        Center(
          child: EarTag(number: animal.visualTagNumber, size: EarTagSize.large),
        ),
        const SizedBox(height: TaSpace.md),
      ],
      body: [
        Container(
          padding: const EdgeInsets.all(TaSpace.md),
          decoration: BoxDecoration(
            color: suspect ? TaColors.clayBg : TaColors.paper,
            borderRadius: const BorderRadius.all(TaRadius.rLg),
            border: Border.all(
              color: suspect ? TaColors.clay : TaColors.tagYellow,
              width: 4,
            ),
          ),
          child: FittedBox(
            child: Text(
              kg == null ? '–' : '${formatKg(kg)} kg',
              textScaler: TextScaler.noScaling,
              style: t.displayLarge!.copyWith(
                fontSize: 96,
                color: suspect ? TaColors.clay : TaColors.ink,
              ),
            ),
          ),
        ),
        if (animal.lastWeightKg > 0) ...[
          const SizedBox(height: TaSpace.sm),
          Text(
            'Última vez: ${formatKg(animal.lastWeightKg)} kg',
            textAlign: TextAlign.center,
            style: t.titleLarge!.copyWith(color: TaColors.inkSoft),
          ),
        ],
      ],
    );
  }
}

/// O que impede o peso digitado de ser gravado.
String? weightProblem(double? kg) {
  if (kg == null) return 'Digite o peso da balança.';
  if (kg < _minKg) return 'Peso baixo demais. Mínimo 15 kg.';
  if (kg > _maxKg) return 'Peso alto demais. Máximo 1500 kg.';
  return null;
}

/// Variação acima de 30% alerta e não bloqueia: o animal está na balança e a
/// fila não espera (AGENTS §2.5.6).
bool isSuspectWeight(double? kg, Animal animal) {
  final last = animal.lastWeightKg;
  return kg != null && last > 0 && (kg - last).abs() / last > 0.30;
}

/// "Quanto pesou?": o brinco, o peso digitado, o da última vez e o teclado.
class WeightEntry extends StatelessWidget {
  const WeightEntry({
    super.key,
    required this.animal,
    required this.value,
    required this.onChanged,
  });

  final Animal animal;
  final String value;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return GuidedSplit(
      lead: [
        Row(
          children: [
            EarTag(number: animal.visualTagNumber, size: EarTagSize.small),
            const SizedBox(width: TaSpace.md),
            Expanded(
              child: NumberDisplay(value: value, unit: 'kg'),
            ),
          ],
        ),
        const SizedBox(height: TaSpace.xs),
        // Em carência, o aviso toma o lugar da última vez: acima do teclado
        // ele rolaria para fora em tela baixa. O último peso volta na
        // conferência.
        if (animal.inWithdrawal)
          WithdrawalAlert(animal, strip: true)
        else
          Text(
            animal.lastWeightKg > 0
                ? 'Última vez: ${formatKg(animal.lastWeightKg)} kg'
                : 'Sem peso anterior',
            textAlign: TextAlign.center,
            style: t.titleMedium,
          ),
        const SizedBox(height: TaSpace.xs),
      ],
      body: [NumberPad(value: value, decimal: true, onChanged: onChanged)],
    );
  }
}

/// Fita da sessão: mostra que o anterior entrou, sem sair da fila.
class _SessionTape extends StatelessWidget {
  const _SessionTape({required this.entries});

  final List<OutboxEntry> entries;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final last = entries.first;
    return StreamBuilder<void>(
      stream: Services.of(context).outbox.changes,
      builder: (context, _) => Wrap(
        spacing: TaSpace.md,
        runSpacing: TaSpace.xs,
        alignment: WrapAlignment.center,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Text(
            entries.length == 1
                ? '1 pesado agora'
                : '${entries.length} pesados agora',
            style: t.titleMedium,
          ),
          Text(
            '${last.subjectLabel}: '
            '${formatKg(last.envelope.payload['weightKg'] as double)} kg',
            style: t.bodyLarge,
          ),
          SyncBadge(last.state, compact: true),
        ],
      ),
    );
  }
}

class _Alert extends StatelessWidget {
  const _Alert(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Container(
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: TaColors.clayBg,
        borderRadius: const BorderRadius.all(TaRadius.rMd),
        border: Border.all(color: TaColors.clay, width: 2),
      ),
      child: Row(
        children: [
          Icon(Icons.warning_amber_rounded, size: 48, color: TaColors.clay),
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

String formatKg(double kg) =>
    (kg == kg.roundToDouble() ? kg.toStringAsFixed(0) : kg.toStringAsFixed(1))
        .replaceAll('.', ',');

String _withdrawalPhrase(Animal animal) =>
    'Em carência até ${dateInWords(animal.withdrawalUntil!.toLocal())}.';

String _whyNotHere(Animal animal) {
  final why = switch (animal.status) {
    LifecycleStatus.inTransit => 'está viajando',
    LifecycleStatus.dead => 'morreu',
    LifecycleStatus.slaughtered => 'foi abatido',
    _ => 'saiu da fazenda',
  };
  return 'Brinco ${animal.visualTagNumber} $why. Não dá para pesar.';
}
