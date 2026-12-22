import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import 'shipment_data.dart';

/// Chegada do caminhão: conta, aponta quem faltou e grava.
///
/// A escolha é na lista do embarque e não por `AnimalFinder`: o gado que chega
/// ainda não está no rebanho deste aparelho.
class ReceiveScreen extends StatefulWidget {
  const ReceiveScreen({super.key, required this.trip});

  final Trip trip;

  @override
  State<ReceiveScreen> createState() => _ReceiveScreenState();
}

class _ReceiveScreenState extends State<ReceiveScreen> {
  String _typed = '';
  final _missing = <String>{};
  bool _saved = false;

  List<ShipmentAnimal> get _expected => widget.trip.animals!;

  static String _name(ShipmentAnimal a) {
    final chip = a.rfidCode?.replaceAll(' ', '') ?? '';
    return a.visualTagNumber ??
        (chip.length >= 4 ? chip.substring(chip.length - 4) : '?');
  }

  static String _spoken(ShipmentAnimal a) => _name(a).split('').join(' ');

  /// O brinco tem tamanho fixo: o número não cresce com a fonte do sistema.
  static Widget _tag(ShipmentAnimal a) => MediaQuery.withNoTextScaling(
    child: EarTag(number: _name(a), size: EarTagSize.small),
  );

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final total = _expected.length;
    final count = int.tryParse(_typed);
    final short = count == null || count > total ? 0 : total - count;
    final missing = _expected
        .where((a) => _missing.contains(a.animalId))
        .toList();

    final counting = GuidedStep(
      question: 'Quantos chegaram?',
      speech: 'Quantos chegaram? Saíram $total.',
      canAdvance: count != null,
      blockedReason: 'Digite o número',
      builder: (_) => GuidedSplit(
        lead: [
          Row(
            children: [
              Column(
                children: [
                  Text('Saíram', style: t.titleMedium),
                  Text('$total', style: t.displayMedium),
                ],
              ),
              const SizedBox(width: TaSpace.md),
              Expanded(child: NumberDisplay(value: _typed)),
            ],
          ),
          const SizedBox(height: TaSpace.sm),
        ],
        body: [
          NumberPad(
            value: _typed,
            maxLength: 4,
            onChanged: (value) => setState(() {
              _typed = value;
              _missing.clear();
            }),
          ),
        ],
      ),
    );

    // A API só recebe a lista de quem chegou: animal a mais não tem como ser
    // dito, e gravar sem ele fecharia o embarque como certo (R16).
    final extra = GuidedStep(
      question: 'Veio gado a mais',
      speech:
          'Veio gado a mais. Aqui não dá para anotar. '
          'Conte de novo ou resolva no site.',
      canAdvance: false,
      blockedReason: 'Conte de novo ou use o site',
      builder: (_) => _Warning(
        'Saíram $total e você contou $count. '
        'Aqui não dá para anotar animal a mais. Separe e resolva no site.',
      ),
    );

    final who = GuidedStep(
      question: short == total ? 'Não chegou nenhum?' : 'Quais faltaram?',
      speech: short == total
          ? 'Não chegou nenhum? Vai ficar marcado para conferir no site.'
          : 'Quais faltaram? Toque em $short. '
                'Vai ficar marcado para conferir no site.',
      canAdvance: short == total || missing.length == short,
      blockedReason: missing.length > short
          ? 'Tire ${missing.length - short}'
          : missing.isEmpty
          ? 'Marque $short'
          : 'Marque mais ${short - missing.length}',
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (short < total) ...[
            GuidedList(
              spacing: TaSpace.sm,
              children: [
                for (final animal in _expected)
                  GuidedChoice(
                    key: ValueKey('missing-${animal.animalId}'),
                    label: 'Brinco ${_name(animal)}',
                    detail: _missing.contains(animal.animalId)
                        ? 'Faltou'
                        : null,
                    leading: _tag(animal),
                    multiple: true,
                    selected: _missing.contains(animal.animalId),
                    onTap: () => setState(() {
                      if (!_missing.remove(animal.animalId)) {
                        _missing.add(animal.animalId);
                      }
                    }),
                  ),
              ],
            ),
            const SizedBox(height: TaSpace.sm),
          ],
          // Depois da lista: com letra grande a área de toque é curta.
          const _Warning('Vai ficar marcado para conferir no site.'),
        ],
      ),
    );

    final check = GuidedStep(
      question: 'Confere?',
      speech: [
        '${count == 1 ? 'Chegou 1' : 'Chegaram $count'} de $total',
        if (short > 0 && short < total)
          'Faltou o brinco ${missing.map(_spoken).join(', o brinco ')}',
        if (short > 0) 'Vai ficar marcado para conferir no site',
      ].join('. '),
      builder: (_) => Column(
        children: [
          Icon(TaIcons.truck, size: 96, color: TaColors.ink),
          Text('$count', style: t.displayLarge!.copyWith(fontSize: 96)),
          Text(
            count == 1 ? 'chegou, de $total' : 'chegaram, de $total',
            style: t.titleLarge,
          ),
          if (short > 0) ...[
            const SizedBox(height: TaSpace.md),
            const _Warning('Vai ficar marcado para conferir no site.'),
            const SizedBox(height: TaSpace.md),
            Text('Faltou', style: t.titleLarge),
            Wrap(
              spacing: TaSpace.sm,
              runSpacing: TaSpace.sm,
              children: [
                for (final animal in short == total ? _expected : missing)
                  _tag(animal),
              ],
            ),
          ],
        ],
      ),
    );

    return GuidedSteps(
      title: 'Receber gado',
      steps: [
        counting,
        if (count != null && count > total)
          extra
        else ...[
          if (short > 0) who,
          check,
        ],
      ],
      finishLabel: 'Registrar chegada',
      finishIcon: Icons.check,
      onFinish: () => _save(count!),
    );
  }

  void _save(int count) {
    if (_saved) return;
    _saved = true;
    final absent = count == 0
        ? _expected.map((a) => a.animalId).toSet()
        : _missing;
    final from = widget.trip.originName;
    Services.of(context).outbox.enqueue(
      kind: EventKind.shipmentReceived,
      subjectId: widget.trip.id,
      subjectType: 'SHIPMENT',
      subjectLabel: from == null ? 'Embarque recebido' : 'Embarque de $from',
      payload: {
        'shipmentId': widget.trip.id,
        'readAnimalIds': [
          for (final a in _expected)
            if (!absent.contains(a.animalId)) a.animalId,
        ],
      },
    );
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (done) => GuidedDoneScreen(
          title: 'Chegada anotada',
          message:
              '${count == 1 ? 'Chegou 1' : 'Chegaram $count'}. '
              'Guardado no aparelho, '
              'sobe sozinho quando tiver internet.',
          picture: Icon(TaIcons.truck, size: 96, color: TaColors.ink),
          againLabel: 'Ver embarques',
          againIcon: TaIcons.truck,
          onAgain: () => Navigator.of(done).pop(),
        ),
      ),
    );
  }
}

class _Warning extends StatelessWidget {
  const _Warning(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(TaSpace.md),
    decoration: BoxDecoration(
      color: TaColors.clayBg,
      borderRadius: const BorderRadius.all(TaRadius.rMd),
    ),
    child: Row(
      children: [
        Icon(Icons.warning_amber_rounded, size: 40, color: TaColors.clay),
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
  );
}
