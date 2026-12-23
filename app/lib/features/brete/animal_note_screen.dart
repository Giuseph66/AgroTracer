import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show HapticFeedback;

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';
import '../vaccination/vaccination_screen.dart' show spokenTag;
import 'cow_drawing.dart';

/// O que se anota num animal com um toque na figura. Cada um grava o mesmo
/// fato que o site grava.
enum AnimalNote {
  bodyScore('Nota do corpo', 'Magro ou gordo?', 'Gravar nota'),
  pregnancy('Toque', 'Prenha ou vazia?', 'Gravar toque'),
  breeding('Cobertura', 'Qual touro?', 'Gravar cobertura'),
  heat('Cio', 'O que você viu?', 'Gravar cio');

  const AnimalNote(this.title, this.question, this.finish);

  final String title;
  final String question;
  final String finish;

  /// Reprodução é registrada na fêmea (ERR-REP-001).
  bool accepts(Animal animal) => this == bodyScore || animal.sex == 'F';
}

const bodyScoreWords = {
  1: 'Muito magro',
  2: 'Magro',
  3: 'Médio',
  4: 'Gordo',
  5: 'Muito gordo',
};

const _pregnancyWords = {'PREGNANT': 'Prenha', 'OPEN': 'Vazia'};

/// O que se viu no cio (Doc 5 §4.11.1).
const heatSignWords = {
  'STANDING': 'Deixa montar',
  'MOUNTING': 'Monta nas outras',
  'MUCUS': 'Corrimento claro',
  'RESTLESS': 'Inquieta, berrando',
};

/// Fila do brete: qual animal, toca na figura, confere, próximo.
class AnimalNoteScreen extends StatefulWidget {
  const AnimalNoteScreen(this.note, {super.key});

  final AnimalNote note;

  @override
  State<AnimalNoteScreen> createState() => _AnimalNoteScreenState();
}

class _AnimalNoteScreenState extends State<AnimalNoteScreen> {
  int _round = 0;

  Future<void> _open(Animal animal) async {
    if (!(ModalRoute.of(context)?.isCurrent ?? true)) return;
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => _Note(widget.note, animal)));
    // Chave nova limpa o número para o próximo da fila.
    if (mounted) setState(() => _round++);
  }

  @override
  Widget build(BuildContext context) {
    final note = widget.note;
    final females = note != AnimalNote.bodyScore;
    final question = females ? 'Qual vaca?' : 'Qual animal?';
    return GuidedPage(
      title: note.title,
      question: question,
      speech: '$question Passe o leitor no brinco ou digite o número.',
      children: [
        AnimalFinder(
          key: ValueKey('note-finder-$_round'),
          where: note.accepts,
          onFound: _open,
        ),
      ],
    );
  }
}

class _Note extends StatefulWidget {
  const _Note(this.note, this.animal);

  final AnimalNote note;
  final Animal animal;

  @override
  State<_Note> createState() => _NoteState();
}

class _NoteState extends State<_Note> {
  int? _score;
  String? _result;
  Animal? _bull;
  String? _sign;

  /// Cio: nulo sem resposta; [_hour] só quando não foi agora.
  bool? _now;
  String _hour = '';
  bool _saved = false;

  bool get _chosen => switch (widget.note) {
    AnimalNote.bodyScore => _score != null,
    AnimalNote.pregnancy => _result != null,
    AnimalNote.breeding => _bull != null,
    AnimalNote.heat => _now == true || _seenAt != null,
  };

  /// A hora digitada é a de hoje; se ainda não chegou, é a de ontem.
  DateTime? get _seenAt {
    final hour = int.tryParse(_hour);
    if (_now != false || hour == null || hour > 23) return null;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day, hour);
    return today.isAfter(now)
        ? DateTime(now.year, now.month, now.day - 1, hour)
        : today;
  }

  String get _when {
    final at = _seenAt;
    if (at == null) return 'Agora';
    final day = DateUtils.isSameDay(at, DateTime.now()) ? 'Hoje' : 'Ontem';
    return '$day, ${at.hour} ${at.hour == 1 ? 'hora' : 'horas'}';
  }

  /// O que foi escolhido, em palavras.
  String get _answer => switch (widget.note) {
    AnimalNote.bodyScore =>
      _score == null ? '' : '${bodyScoreWords[_score]}, nota $_score',
    AnimalNote.pregnancy => _pregnancyWords[_result] ?? '',
    AnimalNote.breeding =>
      _bull == null ? '' : 'Touro ${_bull!.visualTagNumber}',
    AnimalNote.heat => [_when, ?heatSignWords[_sign]].join('. '),
  };

  void _save() {
    // Evento não se apaga: toque repetido não pode gravar duas vezes.
    if (_saved || !_chosen) return;
    _saved = true;
    final services = Services.of(context);
    final animal = widget.animal;
    recordFieldEvents(services, [
      switch (widget.note) {
        AnimalNote.bodyScore => bodyScoreEvent(animal, _score!),
        AnimalNote.pregnancy => pregnancyEvent(animal, _result!),
        AnimalNote.breeding => breedingEvent(animal, _bull!),
        AnimalNote.heat => heatEvent(animal, sign: _sign, at: _seenAt),
      },
    ]);
    HapticFeedback.mediumImpact();
    unawaited(services.sync.sync());
    final answer = _answer;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message: 'Brinco ${animal.visualTagNumber}: $answer.',
          picture: EarTag(
            number: animal.visualTagNumber,
            size: EarTagSize.large,
          ),
          againLabel: 'Outro animal',
          againIcon: Icons.arrow_forward,
          onAgain: () => Navigator.of(doneContext).pop(),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final note = widget.note;
    final tag = widget.animal.visualTagNumber;
    final spoken = 'Brinco ${spokenTag(tag)}';
    return GuidedSteps(
      title: note.title,
      finishLabel: note.finish,
      finishIcon: Icons.check,
      onFinish: _save,
      steps: [
        GuidedStep(
          question: note.question,
          speech: '$spoken. ${note.question}',
          hint: note == AnimalNote.heat ? 'Se quiser. Pode passar.' : null,
          // O sinal do cio é opcional.
          canAdvance: note == AnimalNote.heat || _chosen,
          blockedReason: note == AnimalNote.breeding
              ? 'Escolha o touro.'
              : 'Toque numa figura.',
          builder: _choices,
        ),
        if (note == AnimalNote.heat)
          GuidedStep(
            question: 'Quando você viu?',
            canAdvance: _chosen,
            blockedReason: _now == null
                ? 'Toque em Agora ou Mais cedo.'
                : 'Digite a hora, de 0 a 23.',
            builder: _whenStep,
          ),
        GuidedStep(
          question: 'Está certo?',
          speech: '$spoken. $_answer',
          canAdvance: _chosen,
          builder: _check,
        ),
      ],
    );
  }

  /// Sobre o cartão marcado a figura usa a tinta e o amarelo do cartão.
  Widget _figure({
    int score = 3,
    bool? calf,
    bool selected = false,
    double size = 80,
  }) => CowDrawing(
    score: score,
    calf: calf,
    size: size,
    color: selected ? TaColors.stamp : TaColors.ink,
    back: selected ? TaColors.tagYellow : TaColors.paper,
  );

  Widget _choices(BuildContext context) => switch (widget.note) {
    AnimalNote.bodyScore => EqualHeightGrid(
      columnsFor: (width) => GuidedBigButton.columnsFor(context, width),
      children: [
        for (final entry in bodyScoreWords.entries)
          GuidedPicture(
            key: ValueKey('note-score-${entry.key}'),
            picture: _figure(score: entry.key, selected: _score == entry.key),
            label: entry.value,
            detail: 'Nota ${entry.key}',
            selected: _score == entry.key,
            onTap: () => setState(() => _score = entry.key),
          ),
      ],
    ),
    AnimalNote.pregnancy => EqualHeightGrid(
      columnsFor: (width) => GuidedBigButton.columnsFor(context, width),
      children: [
        for (final entry in _pregnancyWords.entries)
          GuidedPicture(
            key: ValueKey('note-pregnancy-${entry.key}'),
            picture: _figure(
              calf: entry.key == 'PREGNANT',
              selected: _result == entry.key,
            ),
            label: entry.value,
            selected: _result == entry.key,
            onTap: () => setState(() => _result = entry.key),
          ),
      ],
    ),
    AnimalNote.breeding => _bullStep(context),
    AnimalNote.heat => EqualHeightGrid(
      columnsFor: (width) => GuidedBigButton.columnsFor(context, width),
      children: [
        for (final entry in heatSignWords.entries)
          GuidedPicture(
            key: ValueKey('note-heat-${entry.key}'),
            picture: _heatFigure(entry.key, selected: _sign == entry.key),
            label: entry.value,
            selected: _sign == entry.key,
            // Tocar de novo desmarca: o sinal pode ficar sem resposta.
            onTap: () =>
                setState(() => _sign = _sign == entry.key ? null : entry.key),
          ),
      ],
    ),
  };

  /// Duas vacas para a monta: a cheia é a que está sendo anotada.
  Widget _heatFigure(String sign, {bool selected = false, double size = 80}) {
    final ink = selected ? TaColors.stamp : TaColors.ink;
    if (sign == 'MUCUS' || sign == 'RESTLESS') {
      return Icon(
        sign == 'MUCUS' ? TaIcons.water : Icons.campaign,
        size: size,
        color: ink,
      );
    }
    Widget cow(bool noted) => CowDrawing(
      size: size * 0.7,
      color: noted ? ink : ink.withValues(alpha: 0.35),
      back: selected ? TaColors.tagYellow : TaColors.paper,
    );
    return SizedBox(
      width: size * 1.25,
      height: size,
      child: Stack(
        children: [
          Positioned(left: 0, bottom: 0, child: cow(sign == 'STANDING')),
          Positioned(right: 0, top: 0, child: cow(sign == 'MOUNTING')),
        ],
      ),
    );
  }

  Widget _whenStep(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      GuidedList(
        children: [
          for (final (now, label) in const [
            (true, 'Agora'),
            (false, 'Mais cedo'),
          ])
            GuidedChoice(
              key: ValueKey(now ? 'heat-now' : 'heat-earlier'),
              label: label,
              selected: _now == now,
              onTap: () => setState(() => _now = now),
            ),
        ],
      ),
      if (_now == false) ...[
        const SizedBox(height: TaSpace.md),
        Text(
          _seenAt == null ? 'Que horas?' : _when,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.headlineMedium,
        ),
        const SizedBox(height: TaSpace.sm),
        NumberPad(
          value: _hour,
          maxLength: 2,
          compact: true,
          onChanged: (v) => setState(() => _hour = v),
        ),
      ],
    ],
  );

  Widget _bullStep(BuildContext context) {
    final herd = Services.of(context).herd;
    final bulls = herd.animals.any((a) => a.sex == 'M' && a.isOnFarm);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!bulls)
          const TaCard(
            child: Text(
              'Nenhum macho neste aparelho. Anote a cobertura no site.',
            ),
          )
        else ...[
          const Text('Touro de fora: anote no site.'),
          const SizedBox(height: TaSpace.sm),
          AnimalFinder(
            // Chave nova limpa o número e deixa o touro escolhido à vista.
            key: ValueKey('note-bull-${_bull?.animalId}'),
            where: (a) => a.sex == 'M',
            note: _bull == null ? null : 'Touro ${_bull!.visualTagNumber}',
            onFound: (bull) => setState(() => _bull = bull),
          ),
        ],
      ],
    );
  }

  Widget _check(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Column(
      children: [
        EarTag(number: widget.animal.visualTagNumber, size: EarTagSize.large),
        const SizedBox(height: TaSpace.lg),
        switch (widget.note) {
          AnimalNote.bodyScore => _figure(score: _score ?? 3, size: 140),
          AnimalNote.pregnancy => _figure(
            calf: _result == 'PREGNANT',
            size: 140,
          ),
          AnimalNote.breeding => EarTag(number: _bull?.visualTagNumber ?? ''),
          AnimalNote.heat =>
            _sign == null ? const SizedBox() : _heatFigure(_sign!, size: 140),
        },
        const SizedBox(height: TaSpace.md),
        Text(_answer, textAlign: TextAlign.center, style: t.headlineMedium),
      ],
    );
  }
}
