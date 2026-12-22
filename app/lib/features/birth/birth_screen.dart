import 'package:flutter/material.dart';
import 'package:uuid/uuid.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_profile_scope.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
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
            GuidedChoice(
              key: const ValueKey('birth-unknown-mother'),
              label: 'Não sei',
              selected: _unknownMother,
              onTap: () => setState(() => _unknownMother = !_unknownMother),
            ),
            if (!_unknownMother) ...[
              const SizedBox(height: TaSpace.md),
              AnimalFinder(
                where: (a) => a.sex == 'F',
                onFound: (a) => setState(() => _mother = a),
              ),
            ],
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
      blockedReason: taken ? 'Brinco já usado.' : 'Digite ou toque Ainda não.',
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          GuidedChoice(
            key: const ValueKey('birth-no-tag'),
            label: 'Ainda não',
            selected: _noTag,
            onTap: () => setState(() {
              _noTag = !_noTag;
              _tag = '';
            }),
          ),
          const SizedBox(height: TaSpace.md),
          NumberDisplay(value: _tag),
          const SizedBox(height: TaSpace.sm),
          if (taken) ...[
            _Warning('Já tem animal com o brinco $_tag.'),
            const SizedBox(height: TaSpace.sm),
          ],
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
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          GuidedChoice(
            key: const ValueKey('birth-not-weighed'),
            label: 'Não pesei',
            selected: _notWeighed,
            onTap: () => setState(() {
              _notWeighed = !_notWeighed;
              _weight = '';
            }),
          ),
          const SizedBox(height: TaSpace.md),
          NumberDisplay(value: _weight, unit: 'kg'),
          const SizedBox(height: TaSpace.sm),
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
    final speech =
        '$calf, nasceu $_day. $motherText '
        '${_noTag ? 'Ainda sem brinco.' : 'Brinco ${spokenTag(_tag)}.'} '
        '${!_mayWeigh
            ? ''
            : kg == null
            ? 'Sem peso.'
            : '$weightText quilos.'}';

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
                  Text(calf, style: t.headlineMedium),
                  Text(
                    _noTag ? 'Sem brinco' : 'Brinco $_tag',
                    style: t.titleLarge,
                  ),
                  if (_mayWeigh)
                    Text(
                      kg == null ? 'Sem peso' : '$weightText kg',
                      style: t.titleLarge,
                    ),
                  Text(
                    mother == null
                        ? 'Mãe não informada'
                        : 'Mãe ${mother.visualTagNumber}',
                    style: t.titleLarge,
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
                  Row(
                    children: [
                      Icon(Icons.event, size: 48, color: TaColors.ink),
                      const SizedBox(width: TaSpace.md),
                      Expanded(
                        child: Text('Nasceu $_day', style: t.titleLarge),
                      ),
                    ],
                  ),
                  const SizedBox(height: TaSpace.sm),
                  Wrap(
                    spacing: TaSpace.sm,
                    runSpacing: TaSpace.sm,
                    children: [
                      _dayButton('birth-today', 'Hoje', 0),
                      _dayButton('birth-yesterday', 'Ontem', -1),
                      OutlinedButton(
                        key: const ValueKey('birth-other-day'),
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 88),
                        ),
                        onPressed: _pickDate,
                        child: const Text('Outro dia'),
                      ),
                    ],
                  ),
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

  Widget _dayButton(String key, String label, int offset) => OutlinedButton(
    key: ValueKey(key),
    style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
    onPressed: () =>
        setState(() => _birthDate = DateTime.now().add(Duration(days: offset))),
    child: Text(label),
  );

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      firstDate: DateTime(2000),
      lastDate: DateTime.now(),
      initialDate: _birthDate,
    );
    if (picked != null) setState(() => _birthDate = picked);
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

class _Warning extends StatelessWidget {
  const _Warning(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Container(
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: TaColors.clayBg,
        borderRadius: const BorderRadius.all(TaRadius.rMd),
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
