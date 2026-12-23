import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:uuid/uuid.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';

/// Registrar animal que já existe na fazenda: número do brinco e sexo. Raça,
/// nascimento, lote e número oficial se completam no site (Doc 21 §1).
///
/// Fecha devolvendo o animal registrado.
class NewAnimalScreen extends StatefulWidget {
  const NewAnimalScreen({super.key, this.rfid});

  /// Chip que o leitor acabou de ler e não tem cadastro.
  final String? rfid;

  @override
  State<NewAnimalScreen> createState() => _NewAnimalScreenState();
}

class _NewAnimalScreenState extends State<NewAnimalScreen> {
  String _tag = '';
  String? _sex;
  bool _saved = false;

  void _save() {
    final sex = _sex;
    if (_saved || _tag.isEmpty || sex == null) return;
    // Evento não se apaga: toque repetido não pode registrar duas vezes.
    _saved = true;
    final services = Services.of(context);
    final animalId = const Uuid().v7();
    final rfid = services.auth.offers('CHIP')
        ? widget.rfid?.replaceAll(' ', '')
        : null;
    services.outbox.enqueue(
      kind: EventKind.registerAnimal,
      subjectId: animalId,
      animalId: animalId,
      subjectLabel: 'Brinco $_tag',
      payload: {
        'speciesCode': 'BOVINE',
        'sex': sex,
        'birthType': 'IMPORTED_RECORD',
        'initialIdentifiers': [
          {'type': 'VISUAL', 'visualTagNumber': _tag},
          if (rfid != null) {'type': 'RFID', 'rfidCode': rfid},
        ],
      },
    );
    // O animal já aparece na lista e na leitura antes de ter internet.
    services.herd.applyLocalRegistration(
      animalId: animalId,
      visualTagNumber: _tag,
      rfidCode: rfid,
      sex: sex,
    );
    HapticFeedback.mediumImpact();
    final animal = services.herd.byId(animalId);
    final navigator = Navigator.of(context);
    navigator.pushReplacement<void, Animal>(
      MaterialPageRoute(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message: 'Brinco $_tag registrado. Sobe quando tiver internet.',
          picture: EarTag(number: _tag, size: EarTagSize.large),
          againLabel: 'Registrar outro',
          againIcon: TaIcons.tag,
          onAgain: () => Navigator.of(doneContext).pushReplacement(
            MaterialPageRoute<void>(builder: (_) => const NewAnimalScreen()),
          ),
        ),
      ),
      result: animal,
    );
  }

  @override
  Widget build(BuildContext context) {
    final herd = Services.of(context).herd;
    final taken = _tag.isNotEmpty && herd.byTag(_tag).isNotEmpty;
    final spoken = _tag.split('').join(' ');
    final sexWord = _sex == 'F' ? 'Fêmea' : 'Macho';
    return GuidedSteps(
      title: 'Registrar brinco',
      finishLabel: 'Registrar animal',
      finishIcon: Icons.check,
      onFinish: _save,
      steps: [
        GuidedStep(
          question: 'Qual o número?',
          speech: 'Qual o número do brinco? Digite o número.',
          canAdvance: _tag.isNotEmpty && !taken,
          blockedReason: taken
              ? 'Já existe animal com o brinco $_tag.'
              : 'Digite o número do brinco.',
          builder: (_) => GuidedSplit(
            lead: [
              NumberDisplay(value: _tag),
              const SizedBox(height: TaSpace.sm),
            ],
            body: [
              NumberPad(
                value: _tag,
                onChanged: (value) => setState(() => _tag = value),
              ),
            ],
          ),
        ),
        GuidedStep(
          question: 'É macho ou fêmea?',
          canAdvance: _sex != null,
          blockedReason: 'Toque em uma figura.',
          builder: (_) => EqualHeightGrid(
            columnsFor: (_) => 2,
            children: [
              for (final (value, label, icon) in const [
                ('F', 'Fêmea', TaIcons.female),
                ('M', 'Macho', TaIcons.male),
              ])
                GuidedPicture(
                  key: ValueKey('new-animal-$value'),
                  icon: icon,
                  label: label,
                  selected: _sex == value,
                  onTap: () => setState(() => _sex = value),
                ),
            ],
          ),
        ),
        GuidedStep(
          question: 'Está certo?',
          speech: 'Brinco $spoken. $sexWord. Está certo?',
          builder: (context) => Column(
            children: [
              EarTag(number: _tag, size: EarTagSize.large),
              const SizedBox(height: TaSpace.md),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    _sex == 'F' ? TaIcons.female : TaIcons.male,
                    size: 56,
                    color: TaColors.ink,
                  ),
                  const SizedBox(width: TaSpace.sm),
                  Text(
                    sexWord,
                    style: Theme.of(context).textTheme.headlineMedium,
                  ),
                ],
              ),
              if (widget.rfid != null &&
                  !Services.of(context).auth.offers('CHIP')) ...[
                const SizedBox(height: TaSpace.md),
                const Text(
                  'O plano da fazenda não tem chip. Só o número será gravado.',
                  textAlign: TextAlign.center,
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
