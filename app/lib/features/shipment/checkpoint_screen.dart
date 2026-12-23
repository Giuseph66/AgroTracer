import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import 'shipment_data.dart';

/// Os avisos que existem (`CHECKPOINT_KINDS` da API). Todos continuam legíveis
/// no histórico; na estrada só se escolhe o que o caminho do celular não sabe
/// ([_offered]): passar, voltar a andar e chegar o site já conta sozinho.
const checkpointKinds = <String, ({String label, IconData icon})>{
  'PASSED': (label: 'Passei aqui', icon: Icons.where_to_vote),
  'STOPPED': (label: 'Parei', icon: Icons.pause_circle_outline),
  'RESUMED': (label: 'Voltei a andar', icon: Icons.play_circle_outline),
  'PROBLEM': (label: 'Deu problema', icon: Icons.warning_amber_rounded),
  'NEAR': (label: 'Estou chegando', icon: Icons.flag_outlined),
};

const _offered = ['STOPPED', 'PROBLEM'];

typedef _Reason = ({String label, IconData icon});

/// Por que parou ou o que deu errado (`CHECKPOINT_REASONS` da API).
const checkpointReasons = <String, Map<String, _Reason>>{
  'STOPPED': {
    'SLEEP': (label: 'Vou dormir', icon: Icons.bed_outlined),
    'MEAL': (label: 'Vou comer', icon: Icons.restaurant),
    'FUEL': (label: 'Abastecer', icon: Icons.local_gas_station),
    'CATTLE': (label: 'Ver o gado', icon: TaIcons.cow),
    'INSPECTION': (label: 'Fiscalização', icon: Icons.local_police_outlined),
    'BREAKDOWN': (label: 'Defeito', icon: Icons.build_outlined),
    'REST': (label: 'Descansar', icon: Icons.airline_seat_recline_extra),
    'OTHER': (label: 'Outro motivo', icon: Icons.more_horiz),
  },
  'PROBLEM': {
    'BREAKDOWN': (label: 'Caminhão quebrou', icon: Icons.build_outlined),
    'ANIMAL_DOWN': (label: 'Animal caiu ou machucou', icon: TaIcons.bandage),
    'ROAD_CLOSED': (label: 'Estrada fechada', icon: Icons.block),
    'OTHER': (label: 'Outro problema', icon: Icons.more_horiz),
  },
};

/// Nome de um aviso já anotado. "Caminhão carregado" nasce em Carregar o
/// caminhão e não se escolhe na estrada.
String checkpointLabel(Object? kind, [Object? reason]) {
  if (kind == 'LOADED') return 'Caminhão carregado';
  final label = checkpointKinds[kind]?.label ?? '';
  final why = checkpointReasons[kind]?[reason]?.label;
  return why == null ? label : '$label: ${why.toLowerCase()}';
}

/// O lugar é escolhido por figura: tarefa de campo não abre o teclado do
/// sistema, e a API exige dizer onde.
const _places = <String, IconData>{
  'Na estrada': Icons.add_road,
  'No posto': Icons.local_gas_station,
  'Na cidade': Icons.location_city,
  'Na fazenda': TaIcons.barn,
  'Na balsa': Icons.directions_boat_outlined,
  'Em casa': Icons.home_outlined,
};

/// Motivo que já diz o lugar: não se pergunta de novo.
const _impliedPlace = {'FUEL': 'No posto', 'ROAD_CLOSED': 'Na estrada'};

/// Avisar da viagem: parou ou deu problema, por quê, onde, conferir. Funciona
/// sem internet.
class CheckpointScreen extends StatefulWidget {
  const CheckpointScreen({super.key, required this.trip});

  final Trip trip;

  @override
  State<CheckpointScreen> createState() => _CheckpointScreenState();
}

class _CheckpointScreenState extends State<CheckpointScreen> {
  String? _kind;
  String? _reason;
  String? _place;
  bool _saved = false;

  String? get _said => _impliedPlace[_reason] ?? _place;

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
    final reasons = checkpointReasons[_kind] ?? const <String, _Reason>{};
    final reason = reasons[_reason];
    final place = _said;
    final question = _kind == 'PROBLEM' ? 'O que aconteceu?' : 'Por que parou?';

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
              '${_offered.map((k) => checkpointKinds[k]!.label).join('. ')}.',
          canAdvance: kind != null,
          blockedReason: 'Toque numa figura.',
          builder: (context) => _grid(context, [
            for (final code in _offered)
              GuidedPicture(
                key: ValueKey('checkpoint-kind-$code'),
                icon: checkpointKinds[code]!.icon,
                label: checkpointKinds[code]!.label,
                selected: _kind == code,
                onTap: () => setState(() {
                  if (_kind != code) _reason = null;
                  _kind = code;
                }),
              ),
          ]),
        ),
        GuidedStep(
          question: question,
          speech: '$question ${reasons.values.map((r) => r.label).join('. ')}.',
          canAdvance: reason != null,
          blockedReason: 'Toque numa figura.',
          builder: (context) => _grid(context, [
            for (final entry in reasons.entries)
              GuidedPicture(
                key: ValueKey('checkpoint-reason-${entry.key}'),
                icon: entry.value.icon,
                label: entry.value.label,
                selected: _reason == entry.key,
                onTap: () => setState(() => _reason = entry.key),
              ),
          ]),
        ),
        if (!_impliedPlace.containsKey(_reason))
          GuidedStep(
            question: 'Onde?',
            speech: 'Onde? ${_places.keys.join('. ')}.',
            canAdvance: _place != null,
            blockedReason: 'Toque numa figura.',
            builder: (context) => _grid(context, [
              for (final (i, entry) in _places.entries.indexed)
                GuidedPicture(
                  key: ValueKey('checkpoint-place-$i'),
                  icon: entry.value,
                  label: entry.key,
                  selected: _place == entry.key,
                  onTap: () => setState(() => _place = entry.key),
                ),
            ]),
          ),
        GuidedStep(
          question: 'Está certo?',
          speech:
              '${kind?.label ?? ''}. ${reason?.label ?? ''}. ${place ?? ''}. '
              'A fazenda vai ver isso. Está certo?',
          builder: (context) => Column(
            children: [
              Icon(
                reason?.icon ?? TaIcons.truck,
                size: 96,
                color: TaColors.ink,
              ),
              Text(
                kind?.label ?? '',
                textAlign: TextAlign.center,
                style: t.displayMedium,
              ),
              const SizedBox(height: TaSpace.sm),
              Text(
                reason?.label ?? '',
                textAlign: TextAlign.center,
                style: t.headlineMedium,
              ),
              Text(
                place ?? '',
                textAlign: TextAlign.center,
                style: t.headlineMedium,
              ),
              const SizedBox(height: TaSpace.sm),
              Text(
                'A fazenda vai ver isso.',
                textAlign: TextAlign.center,
                style: t.titleMedium,
              ),
            ],
          ),
        ),
      ],
    );
  }

  void _save() {
    final kind = _kind;
    final reason = _reason;
    final place = _said;
    if (_saved || kind == null || reason == null || place == null) return;
    _saved = true;
    final to = widget.trip.destinationName;
    final services = Services.of(context);
    final driving = services.auth.onlyDrives;
    services.outbox.enqueue(
      kind: EventKind.shipmentCheckpoint,
      subjectId: widget.trip.id,
      subjectType: 'SHIPMENT',
      subjectLabel: to == null ? 'Viagem' : 'Viagem para $to',
      payload: {
        'shipmentId': widget.trip.id,
        'kind': kind,
        'reason': reason,
        'place': place,
      },
    );
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (done) => GuidedDoneScreen(
          title: 'Aviso anotado',
          message:
              '${checkpointLabel(kind, reason)}. $place. '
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
