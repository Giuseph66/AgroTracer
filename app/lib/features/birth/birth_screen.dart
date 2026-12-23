import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:uuid/uuid.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/guided_date.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import '../home/home_actions.dart' show homeActionCatalog;
import '../vaccination/vaccination_screen.dart' show dateInWords, spokenTag;

const _uuid = Uuid();

// Faixa de peso que a API aceita (ERR-PES-001).
const _minKg = 15;
const _maxKg = 1500;

/// Parto offline: CALVING → REGISTER_ANIMAL → OFFSPRING_LINK, e WEIGHING se a
/// cria foi pesada. Sem mãe conhecida, só o cadastro da cria.
class BirthScreen extends StatefulWidget {
  const BirthScreen({super.key, this.mother});

  /// Mãe já em mãos: pula a pergunta "Quem é a mãe?".
  final Animal? mother;

  @override
  State<BirthScreen> createState() => _BirthScreenState();
}

class _BirthScreenState extends State<BirthScreen> {
  Animal? _mother;
  bool _unknownMother = false;
  String? _sex;
  String _tag = '';
  bool _noTag = false;
  String _weight = '';
  late bool _notWeighed = !_mayWeigh;
  DateTime _birthDate = DateTime.now();
  final _breed = TextEditingController();
  bool _saved = false;

  late final Animal? _preset = _canBeMother(widget.mother)
      ? widget.mother
      : null;

  static bool _canBeMother(Animal? a) =>
      a != null && a.sex == 'F' && a.isOnFarm;

  @override
  void initState() {
    super.initState();
    _mother = _preset;
  }

  @override
  void dispose() {
    _breed.dispose();
    super.dispose();
  }

  /// Doc 7: PROD registra nascimento e não pesagem. Perguntar o peso a quem
  /// não pode gravá-lo viraria um registro recusado na fila.
  late final bool _mayWeigh = homeActionCatalog
      .firstWhere((action) => action.id == 'weighing')
      .access
      .allows(Services.of(context).auth);

  double? get _kg => _notWeighed ? null : parsePadNumber(_weight);

  bool get _weightOk =>
      _notWeighed || (_kg != null && _kg! >= _minKg && _kg! <= _maxKg);

  bool _tagTaken(AppServices services) =>
      !_noTag &&
      _tag.isNotEmpty &&
      services.herd.byTag(_tag).any((a) => a.isOnFarm);

  String get _day {
    final today = DateUtils.dateOnly(DateTime.now());
    final picked = DateUtils.dateOnly(_birthDate);
    if (picked == today) return 'hoje';
    if (picked == DateUtils.addDaysToDate(today, -1)) return 'ontem';
    return 'dia ${dateInWords(_birthDate)}';
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final guided = UiProfileScope.styleOf(context).isGuided;
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) => GuidedSteps(
        title: 'Nascimento',
        finishLabel: 'Registrar',
        finishIcon: TaIcons.calf,
        onFinish: () => _save(services),
        steps: [
          if (_preset == null) _motherStep(),
          _sexStep(),
          _tagStep(services),
          if (_mayWeigh) _weightStep(),
          _confirmStep(services, guided),
        ],
      ),
    );
  }

  GuidedStep _motherStep() {
    final mother = _mother;
    return GuidedStep(
      question: 'Quem é a mãe?',
      canAdvance: mother != null || _unknownMother,
      blockedReason: 'Escolha a vaca.',
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (mother != null) ...[
            MediaQuery.withNoTextScaling(
              child: Center(
                child: EarTag(
                  number: mother.visualTagNumber,
                  size: EarTagSize.large,
                ),
              ),
            ),
            const SizedBox(height: TaSpace.md),
            OutlinedButton.icon(
              key: const ValueKey('birth-change-mother'),
              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
              onPressed: () => setState(() => _mother = null),
              icon: const Icon(Icons.swap_horiz),
              label: const Text('Outra vaca'),
            ),
          ] else ...[
            AnimalFinder(
              where: (a) => a.sex == 'F',
              onFound: (a) => setState(() {
                _mother = a;
                _unknownMother = false;
              }),
              skipKey: const ValueKey('birth-unknown-mother'),
              skipLabel: 'Não sei',
              skipped: _unknownMother,
              onSkip: () => setState(() => _unknownMother = !_unknownMother),
            ),
          ],
        ],
      ),
    );
  }

  GuidedStep _sexStep() {
    Widget picture(String sex, IconData icon, String label) => GuidedPicture(
      key: ValueKey('birth-sex-$sex'),
      icon: icon,
      label: label,
      selected: _sex == sex,
      onTap: () => setState(() => _sex = sex),
    );
    return GuidedStep(
      question: 'Macho ou fêmea?',
      canAdvance: _sex != null,
      blockedReason: 'Toque numa figura.',
      builder: (_) => Column(
        children: [
          Icon(TaIcons.calf, size: 96, color: TaColors.ink),
          const SizedBox(height: TaSpace.md),
          EqualHeightGrid(
            columnsFor: (_) => 2,
            children: [
              picture('F', TaIcons.female, 'Fêmea'),
              picture('M', TaIcons.male, 'Macho'),
            ],
          ),
        ],
      ),
    );
  }

  GuidedStep _tagStep(AppServices services) {
    final taken = _tagTaken(services);
    return GuidedStep(
      question: 'Tem brinco?',
      canAdvance: _noTag || (_tag.isNotEmpty && !taken),
      blockedReason: taken
          ? 'Já tem animal com o brinco $_tag.'
          : 'Digite ou toque Ainda não.',
      builder: (_) => GuidedSplit(
        lead: [
          NumberOrNot(
            display: NumberDisplay(value: _tag),
            notKey: const ValueKey('birth-no-tag'),
            notLabel: 'Ainda não',
            not: _noTag,
            onNot: () => setState(() {
              _noTag = !_noTag;
              _tag = '';
            }),
          ),
          const SizedBox(height: TaSpace.sm),
        ],
        body: [
          NumberPad(
            value: _tag,
            onChanged: (value) => setState(() {
              _tag = value;
              _noTag = false;
            }),
          ),
        ],
      ),
    );
  }

  GuidedStep _weightStep() {
    final outOfRange = !_notWeighed && _weight.isNotEmpty && !_weightOk;
    return GuidedStep(
      question: 'Pesou?',
      canAdvance: _weightOk,
      blockedReason: outOfRange
          ? 'De $_minKg a $_maxKg quilos.'
          : 'Digite ou toque Não pesei.',
      builder: (_) => GuidedSplit(
        lead: [
          NumberOrNot(
            display: NumberDisplay(value: _weight, unit: 'kg'),
            notKey: const ValueKey('birth-not-weighed'),
            notLabel: 'Não pesei',
            not: _notWeighed,
            onNot: () => setState(() {
              _notWeighed = !_notWeighed;
              _weight = '';
            }),
          ),
          const SizedBox(height: TaSpace.sm),
        ],
        body: [
          NumberPad(
            value: _weight,
            decimal: true,
            onChanged: (value) => setState(() {
              _weight = value;
              _notWeighed = false;
            }),
          ),
        ],
      ),
    );
  }

  GuidedStep _confirmStep(AppServices services, bool guided) {
    final mother = _mother;
    final female = _sex == 'F';
    final kg = _kg;
    final weightText = _weight.endsWith(',')
        ? _weight.substring(0, _weight.length - 1)
        : _weight;
    final calf = female ? 'Bezerra' : 'Bezerro';
    final motherText = mother == null
        ? 'Mãe não informada.'
        : 'Mãe: brinco ${spokenTag(mother.visualTagNumber)}.';
    final tagText = _noTag ? 'Ainda sem brinco.' : 'Brinco ${spokenTag(_tag)}.';
    final kgText = kg == null ? 'Sem peso.' : '$weightText quilos.';
    // Na ordem em que está escrito, para o destaque descer junto com a voz.
    final speech = [
      '$calf.',
      tagText,
      if (_mayWeigh) kgText,
      motherText,
      'Nasceu $_day.',
    ].join(' ');

    return GuidedStep(
      question: 'Está certo?',
      speech: speech,
      canAdvance:
          (mother != null || _unknownMother) &&
          _sex != null &&
          !_tagTaken(services) &&
          _weightOk,
      blockedReason: 'Volte e complete.',
      builder: (context) {
        final t = Theme.of(context).textTheme;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            TaCard(
              child: Column(
                children: [
                  Icon(TaIcons.calf, size: 80, color: TaColors.ink),
                  ReadAloud(
                    text: calf,
                    child: Text(calf, style: t.headlineMedium),
                  ),
                  ReadAloud(
                    text: tagText,
                    child: Text(
                      _noTag ? 'Sem brinco' : 'Brinco $_tag',
                      style: t.titleLarge,
                    ),
                  ),
                  if (_mayWeigh)
                    ReadAloud(
                      text: kgText,
                      child: Text(
                        kg == null ? 'Sem peso' : '$weightText kg',
                        style: t.titleLarge,
                      ),
                    ),
                  ReadAloud(
                    text: motherText,
                    child: Text(
                      mother == null
                          ? 'Mãe não informada'
                          : 'Mãe ${mother.visualTagNumber}',
                      style: t.titleLarge,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: TaSpace.md),
            // A data assumida fica escrita e se troca aqui mesmo.
            TaCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ReadAloud(
                    text: 'Nasceu $_day',
                    child: Row(
                      children: [
                        Icon(Icons.event, size: 48, color: TaColors.ink),
                        const SizedBox(width: TaSpace.md),
                        Expanded(
                          child: Text('Nasceu $_day', style: t.titleLarge),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: TaSpace.md),
                  _dayChoices(),
                ],
              ),
            ),
            if (!guided) ...[
              const SizedBox(height: TaSpace.md),
              TextField(
                key: const ValueKey('birth-breed'),
                controller: _breed,
                decoration: const InputDecoration(
                  labelText: 'Raça (se souber)',
                ),
              ),
            ],
          ],
        );
      },
    );
  }

  /// Fica marcado o dia que vai ser gravado.
  Widget _dayChoices() {
    final today = DateUtils.dateOnly(DateTime.now());
    final yesterday = DateUtils.addDaysToDate(today, -1);
    final day = DateUtils.dateOnly(_birthDate);
    final other = day != today && day != yesterday;
    return EqualHeightGrid(
      columnsFor: (width) =>
          width / MediaQuery.textScalerOf(context).scale(1) >= 270 ? 3 : 1,
      spacing: TaSpace.sm,
      children: [
        _DayChoice(
          key: const ValueKey('birth-today'),
          label: 'Hoje',
          selected: day == today,
          onTap: () => setState(() => _birthDate = DateTime.now()),
        ),
        _DayChoice(
          key: const ValueKey('birth-yesterday'),
          label: 'Ontem',
          selected: day == yesterday,
          onTap: () => setState(
            () => _birthDate = DateTime.now().subtract(const Duration(days: 1)),
          ),
        ),
        _DayChoice(
          key: const ValueKey('birth-other-day'),
          label: other ? DateFormat('dd/MM/yy').format(day) : 'Outro dia',
          icon: Icons.calendar_month,
          selected: other,
          onTap: _pickDate,
        ),
      ],
    );
  }

  Future<void> _pickDate() async {
    final picked = await pickGuidedDate(
      context,
      title: 'Nascimento',
      question: 'Que dia nasceu?',
      initial: _birthDate,
      first: DateTime(2000),
    );
    if (picked != null && mounted) setState(() => _birthDate = picked);
  }

  void _save(AppServices services) {
    final mother = _mother;
    final sex = _sex;
    if (_saved ||
        sex == null ||
        (mother == null && !_unknownMother) ||
        _tagTaken(services) ||
        !_weightOk) {
      return;
    }
    _saved = true;
    final calfId = _uuid.v7();
    final visual = _noTag ? '' : _tag;
    final breed = _breed.text.trim().toUpperCase();
    final birth = _birthDate.toIso8601String();
    final label = visual.isEmpty ? 'Cria sem brinco' : 'Brinco $visual';
    final kg = _kg;

    if (mother != null) {
      services.outbox.enqueue(
        kind: EventKind.calving,
        subjectId: mother.animalId,
        animalId: mother.animalId,
        subjectLabel: 'Brinco ${mother.visualTagNumber}',
        payload: {'calfId': calfId, 'birthDate': birth},
      );
    }
    services.outbox.enqueue(
      kind: EventKind.registerAnimal,
      subjectId: calfId,
      animalId: calfId,
      subjectLabel: label,
      payload: {
        'speciesCode': 'BOVINE',
        'sex': sex,
        'birthType': 'BORN_ON_PROPERTY',
        'birthDate': birth,
        'breedCode': breed.isEmpty ? null : breed,
        'damId': ?mother?.animalId,
        'initialIdentifiers': [
          if (visual.isNotEmpty) {'type': 'VISUAL', 'visualTagNumber': visual},
        ],
      },
    );
    if (mother != null) {
      services.outbox.enqueue(
        kind: EventKind.offspringLink,
        subjectId: calfId,
        animalId: calfId,
        subjectLabel: label,
        payload: {'damId': mother.animalId},
      );
    }
    services.herd.applyLocalRegistration(
      animalId: calfId,
      // Mesmo sinal que a lista do servidor usa para cria sem brinco.
      visualTagNumber: visual.isEmpty ? '—' : visual,
      sex: sex,
      breed: breed,
      birthDate: _birthDate,
      damId: mother?.animalId,
    );
    if (kg != null) {
      services.outbox.enqueue(
        kind: EventKind.weighing,
        subjectId: calfId,
        animalId: calfId,
        subjectLabel: label,
        payload: {'weightKg': kg, 'weightSource': 'MANUAL'},
      );
      services.herd.applyLocalWeighing(calfId, kg);
    }

    Navigator.of(context).pushReplacement(
      MaterialPageRoute(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message:
              '${sex == 'F' ? 'Bezerra registrada' : 'Bezerro registrado'}. '
              'Sobe quando tiver internet.',
          picture: visual.isEmpty
              ? Icon(TaIcons.calf, size: 96, color: TaColors.ink)
              : MediaQuery.withNoTextScaling(child: EarTag(number: visual)),
          againLabel: 'Outro nascimento',
          againIcon: TaIcons.calf,
          onAgain: () => Navigator.of(doneContext).pushReplacement(
            MaterialPageRoute(builder: (_) => const BirthScreen()),
          ),
        ),
      ),
    );
  }
}

/// Resposta curta que fica marcada: amarela, com visto e borda grossa.
class _DayChoice extends StatelessWidget {
  const _DayChoice({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.icon,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  /// Aparece enquanto não está marcada; marcada, o lugar é do visto.
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final fg = selected ? TaColors.stamp : TaColors.ink;
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      onTap: onTap,
      excludeSemantics: true,
      child: OutlinedButton(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(0, 88),
          padding: const EdgeInsets.all(TaSpace.xs),
          backgroundColor: selected ? TaColors.tagYellow : null,
          foregroundColor: fg,
          side: BorderSide(
            color: selected ? TaColors.stamp : TaColors.edge,
            width: selected ? 4 : 2,
          ),
        ),
        onPressed: onTap,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (selected)
              const Icon(Icons.check_circle, size: 28)
            else if (icon != null)
              Icon(icon, size: 28),
            FittedBox(fit: BoxFit.scaleDown, child: Text(label, maxLines: 1)),
          ],
        ),
      ),
    );
  }
}
