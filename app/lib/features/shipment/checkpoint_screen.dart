import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import 'shipment_data.dart';

/// O que se pode avisar numa viagem (`CHECKPOINT_KINDS` da API).
const checkpointKinds = <String, ({String label, IconData icon})>{
  'PASSED': (label: 'Passei aqui', icon: Icons.where_to_vote),
  'STOPPED': (label: 'Parei', icon: Icons.pause_circle_outline),
  'RESUMED': (label: 'Voltei a andar', icon: Icons.play_circle_outline),
  'PROBLEM': (label: 'Deu problema', icon: Icons.warning_amber_rounded),
  'NEAR': (label: 'Estou chegando', icon: Icons.flag_outlined),
};

/// Nome de um aviso já anotado. "Caminhão carregado" nasce em Carregar o
/// caminhão e não se escolhe na estrada.
String checkpointLabel(Object? kind) => kind == 'LOADED'
    ? 'Caminhão carregado'
    : checkpointKinds[kind]?.label ?? '';

/// O lugar é escolhido por figura: tarefa de campo não abre o teclado do
/// sistema, e a API exige dizer onde.
const _places = <String, IconData>{
  'Na estrada': Icons.add_road,
  'No posto': Icons.local_gas_station,
  'Na barreira': Icons.local_police_outlined,
  'Na balsa': Icons.directions_boat_outlined,
  'Na cidade': Icons.location_city,
  'Na fazenda': TaIcons.barn,
};

/// Avisar da viagem: o que aconteceu, onde, conferir. Funciona sem internet.
class CheckpointScreen extends StatefulWidget {
  const CheckpointScreen({super.key, required this.trip});

  final Trip trip;

  @override
  State<CheckpointScreen> createState() => _CheckpointScreenState();
}

class _CheckpointScreenState extends State<CheckpointScreen> {
  String? _kind;
  String? _place;
  bool _saved = false;

  Widget _grid(BuildContext context, List<Widget> children) => EqualHeightGrid(
    // Letra do sistema grande: menos colunas, para a palavra não quebrar.
    columnsFor: (width) => (width / MediaQuery.textScalerOf(context).scale(150))
        .floor()
        .clamp(1, isWideScreen(context) ? 3 : 2),
    children: children,
  );

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final kind = checkpointKinds[_kind];
    final place = _place;

    return GuidedSteps(
      title: 'Avisar',
      finishLabel: 'Avisar',
      finishIcon: Icons.check,
      onFinish: _save,
      steps: [
        GuidedStep(
          question: 'O que houve?',
          speech:
              'O que houve na viagem? '
              '${checkpointKinds.values.map((k) => k.label).join('. ')}.',
          canAdvance: kind != null,
          blockedReason: 'Toque numa figura.',
          builder: (context) => _grid(context, [
            for (final entry in checkpointKinds.entries)
              GuidedPicture(
                key: ValueKey('checkpoint-kind-${entry.key}'),
                icon: entry.value.icon,
                label: entry.value.label,
                selected: _kind == entry.key,
                onTap: () => setState(() => _kind = entry.key),
              ),
          ]),
        ),
        GuidedStep(
          question: 'Onde?',
          speech: 'Onde? ${_places.keys.join('. ')}.',
          canAdvance: place != null,
          blockedReason: 'Toque numa figura.',
          builder: (context) => _grid(context, [
            for (final (i, entry) in _places.entries.indexed)
              GuidedPicture(
                key: ValueKey('checkpoint-place-$i'),
                icon: entry.value,
                label: entry.key,
                selected: place == entry.key,
                onTap: () => setState(() => _place = entry.key),
              ),
          ]),
        ),
        GuidedStep(
          question: 'Está certo?',
          speech: '${kind?.label ?? ''}. ${place ?? ''}. Está certo?',
          builder: (context) => Column(
            children: [
              Icon(kind?.icon ?? TaIcons.truck, size: 96, color: TaColors.ink),
              Text(
                kind?.label ?? '',
                textAlign: TextAlign.center,
                style: t.displayMedium,
              ),
              const SizedBox(height: TaSpace.sm),
              Text(
                place ?? '',
                textAlign: TextAlign.center,
                style: t.headlineMedium,
              ),
            ],
          ),
        ),
      ],
    );
  }

  void _save() {
    final kind = _kind;
    final place = _place;
    if (_saved || kind == null || place == null) return;
    _saved = true;
    final to = widget.trip.destinationName;
    final services = Services.of(context);
    final driving = services.auth.onlyDrives;
    services.outbox.enqueue(
      kind: EventKind.shipmentCheckpoint,
      subjectId: widget.trip.id,
      subjectType: 'SHIPMENT',
      subjectLabel: to == null ? 'Viagem' : 'Viagem para $to',
      payload: {'shipmentId': widget.trip.id, 'kind': kind, 'place': place},
    );
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (done) => GuidedDoneScreen(
          title: 'Aviso anotado',
          message:
              '${checkpointKinds[kind]!.label}. $place. '
              'Sobe sozinho quando tiver internet.',
          picture: Icon(TaIcons.truck, size: 96, color: TaColors.ink),
          againLabel: driving ? 'Ver viagem' : 'Ver embarques',
          againIcon: TaIcons.truck,
          onAgain: () => Navigator.of(done).pop(),
        ),
      ),
    );
  }
}
