import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show HapticFeedback;
import 'package:uuid/uuid.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';
import '../areas/move_screen.dart' show PaddockChoice, moveAccess;
import '../pass/pass_screen.dart' show PassService, passAccess;
import '../vaccination/vaccination_screen.dart' show spokenTag;

/// Fim da fase de desmamado (o mesmo do site): daí em diante é animal criado.
const _grownMonths = 24;

/// As mesmas faixas da Pesagem.
const _minKg = 15.0;
const _maxKg = 1500.0;

double? _kg(String typed) => double.tryParse(typed.replaceAll(',', '.'));

/// Desmame: quais bezerros, pasto novo e peso se quiser. Grava a data e
/// reaproveita a troca de pasto e a pesagem de sempre.
class WeaningScreen extends StatefulWidget {
  const WeaningScreen({super.key});

  @override
  State<WeaningScreen> createState() => _WeaningScreenState();
}

class _WeaningScreenState extends State<WeaningScreen> {
  static const _stay = '';

  final _calves = <Animal>[];
  final _weights = <String, String>{};

  /// Nulo sem resposta; [_stay] quando ficam onde estão.
  String? _destination;
  int _round = 0;
  bool _saved = false;

  bool _listed(Animal a) => _calves.any((c) => c.animalId == a.animalId);

  bool _young(Animal a) {
    final birth = a.birthDate;
    final months = birth == null
        ? a.ageMonths
        : completedMonths(birth, DateTime.now());
    return months == null || months < _grownMonths;
  }

  String? _whyNot(Animal a) {
    final tag = 'Brinco ${a.visualTagNumber}';
    if (hasWeaned(a, Services.of(context).outbox)) {
      return '$tag já foi desmamado.';
    }
    if (_listed(a)) return '$tag já está na lista.';
    return _young(a) ? null : '$tag já é animal criado.';
  }

  String get _count =>
      _calves.length == 1 ? '1 bezerro' : '${_calves.length} bezerros';

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final auth = services.auth;
    final canMove = moveAccess.allows(auth);
    // Pesagem não é de todo papel (Doc 7).
    final canWeigh = passAccess(PassService.weigh).allows(auth);
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) {
        final paddocks = services.herd.paddocks;
        final paddock = paddocks.where((p) => p.id == _destination).firstOrNull;
        final bad = _calves.any((c) {
          final typed = _weights[c.animalId];
          if (typed == null) return false;
          final kg = _kg(typed);
          return kg == null || kg < _minKg || kg > _maxKg;
        });
        final tags = _calves
            .map((c) => 'Brinco ${spokenTag(c.visualTagNumber)}')
            .join(', ');
        final where = paddock == null ? null : 'Vão para ${paddock.name}.';
        return GuidedSteps(
          title: 'Desmamar',
          finishLabel: 'Anotar desmame',
          finishIcon: Icons.check,
          onFinish: _save,
          steps: [
            GuidedStep(
              question: 'Quais bezerros?',
              canAdvance: _calves.isNotEmpty,
              blockedReason: 'Passe o leitor ou digite o número.',
              builder: _calvesStep,
            ),
            if (canMove && paddocks.isNotEmpty)
              GuidedStep(
                question: 'Para qual pasto?',
                canAdvance: _destination != null,
                blockedReason: 'Toque no pasto.',
                builder: (_) => GuidedList(
                  children: [
                    GuidedChoice(
                      key: const ValueKey('wean-stay'),
                      label: 'Ficam onde estão',
                      selected: _destination == _stay,
                      onTap: () => setState(() => _destination = _stay),
                    ),
                    for (final p in paddocks)
                      PaddockChoice(
                        key: ValueKey('wean-paddock-${p.id}'),
                        paddock: p,
                        services: services,
                        selected: p.id == _destination,
                        onTap: () => setState(() => _destination = p.id),
                      ),
                  ],
                ),
              ),
            if (canWeigh)
              GuidedStep(
                question: 'Quanto pesam?',
                hint: 'Se não pesou, pode passar.',
                canAdvance: !bad,
                blockedReason: 'Peso vai de 15 a 1500 kg.',
                builder: _weightStep,
              ),
            GuidedStep(
              question: 'Está certo?',
              speech: [
                'Desmame de $tags.',
                ?where,
                for (final c in _calves)
                  if (_weights[c.animalId] case final w?)
                    'Brinco ${spokenTag(c.visualTagNumber)}, $w quilos.',
              ].join(' '),
              builder: (context) {
                final t = Theme.of(context).textTheme;
                return Column(
                  children: [
                    Text(_count, style: t.displayMedium),
                    if (where != null)
                      Text(
                        where,
                        textAlign: TextAlign.center,
                        style: t.headlineMedium,
                      ),
                    const SizedBox(height: TaSpace.md),
                    for (final c in _calves)
                      Text(
                        [
                          'Brinco ${c.visualTagNumber}',
                          if (_weights[c.animalId] case final w?) '$w kg',
                        ].join(', '),
                        textAlign: TextAlign.center,
                        style: t.titleLarge,
                      ),
                  ],
                );
              },
            ),
          ],
        );
      },
    );
  }

  Widget _calvesStep(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      AnimalFinder(
        // Chave nova limpa o número para o próximo bezerro.
        key: ValueKey('wean-finder-$_round'),
        where: (a) => _whyNot(a) == null,
        whyNot: _whyNot,
        note: _calves.isEmpty ? null : _count,
        onFound: (a) => setState(() {
          if (_listed(a)) return;
          _calves.add(a);
          _round++;
        }),
      ),
      for (final calf in _calves) ...[
        const SizedBox(height: TaSpace.sm),
        GuidedChoice(
          key: ValueKey('wean-calf-${calf.animalId}'),
          label: 'Brinco ${calf.visualTagNumber}',
          detail: 'Toque para tirar',
          multiple: true,
          selected: true,
          onTap: () => setState(() {
            _calves.remove(calf);
            _weights.remove(calf.animalId);
          }),
        ),
      ],
    ],
  );

  Widget _weightStep(BuildContext context) => GuidedList(
    children: [
      for (final calf in _calves)
        GuidedChoice(
          key: ValueKey('wean-weight-${calf.animalId}'),
          label: 'Brinco ${calf.visualTagNumber}',
          detail: switch (_weights[calf.animalId]) {
            final w? => '$w kg',
            _ => 'Toque para pesar',
          },
          leading: Icon(TaIcons.scale, size: 40, color: TaColors.ink),
          selected: _weights.containsKey(calf.animalId),
          onTap: () async {
            final typed = await Navigator.of(context).push<String>(
              MaterialPageRoute(
                builder: (_) => _Weigh(calf, _weights[calf.animalId] ?? ''),
              ),
            );
            if (typed == null || !mounted) return;
            setState(() {
              if (typed.isEmpty) {
                _weights.remove(calf.animalId);
              } else {
                _weights[calf.animalId] = typed;
              }
            });
          },
        ),
    ],
  );

  void _save() {
    // Evento não se apaga: toque repetido não pode gravar duas vezes.
    if (_saved || _calves.isEmpty) return;
    _saved = true;
    final services = Services.of(context);
    final paddock = services.herd.paddocks
        .where((p) => p.id == _destination)
        .firstOrNull;
    final batch = const Uuid().v7();
    recordFieldEvents(services, [
      for (final calf in _calves) ...[
        weaningEvent(calf),
        if (paddock != null && calf.paddockId != paddock.id)
          paddockEvent(calf, paddock, batch),
        if (_weights[calf.animalId] case final typed?)
          weighingEvent(calf, _kg(typed)!),
      ],
    ]);
    HapticFeedback.mediumImpact();
    unawaited(services.sync.sync());
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (done) => GuidedDoneScreen(
          title: 'Desmame anotado',
          message: '$_count. Sobe quando tiver internet.',
          picture: Icon(TaIcons.calf, size: 96, color: TaColors.ink),
          againLabel: 'Desmamar mais',
          againIcon: TaIcons.calf,
          onAgain: () => Navigator.of(done).pushReplacement(
            MaterialPageRoute<void>(builder: (_) => const WeaningScreen()),
          ),
        ),
      ),
    );
  }
}

/// Peso de um bezerro; vazio tira o que estava.
class _Weigh extends StatefulWidget {
  const _Weigh(this.calf, this.initial);

  final Animal calf;
  final String initial;

  @override
  State<_Weigh> createState() => _WeighState();
}

class _WeighState extends State<_Weigh> {
  late String _typed = widget.initial;

  @override
  Widget build(BuildContext context) {
    final tag = widget.calf.visualTagNumber;
    final kg = _kg(_typed);
    final ok = _typed.isEmpty || (kg != null && kg >= _minKg && kg <= _maxKg);
    return GuidedPage(
      title: 'Peso',
      question: 'Quanto pesa o $tag?',
      speech: 'Quanto pesa o brinco ${spokenTag(tag)}?',
      footer: FilledButton(
        key: const ValueKey('wean-weight-ok'),
        onPressed: ok ? () => Navigator.of(context).pop(_typed) : null,
        child: Text(ok ? 'Guardar peso' : 'Peso vai de 15 a 1500 kg'),
      ),
      children: [
        NumberDisplay(value: _typed, unit: 'kg'),
        const SizedBox(height: TaSpace.sm),
        NumberPad(
          value: _typed,
          decimal: true,
          onChanged: (v) => setState(() => _typed = v),
        ),
      ],
    );
  }
}
