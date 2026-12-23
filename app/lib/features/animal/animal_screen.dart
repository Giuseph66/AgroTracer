import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../brete/animal_note_screen.dart' show heatSignWords;
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/herd_repository.dart';
import '../../domain/models.dart';
import '../areas/move_screen.dart';
import '../death/death_screen.dart';
import '../notice/notice_kinds.dart';
import '../identifier/reidentification_screen.dart';
import '../vaccination/vaccination_screen.dart';
import '../weighing/weighing_screen.dart';

// Mesmos valores das ações do Início (`home_actions.dart`).
const _weighAccess = UiAccess(
  permissions: {'field.operate'},
  roles: {'OPER', 'TECN'},
  legacyRoles: {'OPER', 'TECN'},
);
const _vaccinateAccess = UiAccess(
  permissions: {'health.apply'},
  roles: {'OPER', 'PROD', 'TECN', 'VETE'},
  legacyRoles: {'PROD', 'TECN', 'VETE'},
  creates: 'HEALTH',
);
const _moveAccess = UiAccess(
  permissions: {'field.operate'},
  roles: {'OPER', 'PROD', 'TECN'},
  legacyRoles: {'OPER', 'PROD', 'TECN'},
  creates: 'PADDOCKS',
);

/// Ficha do animal: brinco, como ele está, o que dá para fazer e a história.
class AnimalScreen extends StatefulWidget {
  const AnimalScreen({super.key, required this.animal});
  final Animal animal;

  @override
  State<AnimalScreen> createState() => _AnimalScreenState();
}

class _AnimalScreenState extends State<AnimalScreen> {
  Future<TimelineResult>? _timeline;
  Future<List<AnimalIdentifier>>? _identifiers;
  Future<List<AnimalRelation>>? _relations;
  bool _details = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _timeline ??= Services.of(context).herd.timeline(widget.animal.animalId);
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) => StreamBuilder<void>(
        stream: services.outbox.changes,
        builder: (context, _) => _buildPage(
          context,
          services,
          services.herd.byId(widget.animal.animalId) ?? widget.animal,
        ),
      ),
    );
  }

  Widget _buildPage(BuildContext context, AppServices services, Animal animal) {
    final t = Theme.of(context).textTheme;
    final status = _statusOf(animal);
    final sex = animal.sex == 'F' ? 'Fêmea' : 'Macho';
    final weight = animal.lastWeightKg > 0
        ? '${animal.lastWeightKg.toStringAsFixed(0)} kg'
        : 'sem peso';
    final paddock = animal.paddockId == null
        ? 'sem pasto'
        : services.herd.paddocks
                  .where((p) => p.id == animal.paddockId)
                  .firstOrNull
                  ?.name ??
              'pasto sem nome';
    final age = switch (animal.ageMonths) {
      null => 'idade não informada',
      0 => 'menos de 1 mês',
      1 => '1 mês',
      final months => '$months meses',
    };
    final speech =
        'Brinco ${animal.visualTagNumber.split('').join(' ')}. $sex. '
        '${status.label}. '
        '${animal.lastWeightKg > 0 ? 'Último peso $weight' : 'Sem peso'}.';

    return AutoSpeak(
      text: speech,
      child: Scaffold(
        appBar: guidedAppBar(context, title: 'Animal', speech: speech),
        body: SafeArea(
          top: false,
          child: ListView(
            padding: const EdgeInsets.all(TaSpace.md),
            children: [
              GuidedWidth(
                child: GuidedSplit(
                  lead: [
                    Center(
                      // O número é desenho: letra ampliada quebraria a placa.
                      child: MediaQuery.withNoTextScaling(
                        child: EarTag(
                          number: animal.visualTagNumber,
                          size: EarTagSize.large,
                        ),
                      ),
                    ),
                    const SizedBox(height: TaSpace.md),
                    _StatusBanner(status),
                    const SizedBox(height: TaSpace.md),
                    EqualHeightGrid(
                      columnsFor: (width) => width >= 600 ? 4 : 2,
                      children: [
                        _Fact(
                          animal.sex == 'F' ? TaIcons.female : TaIcons.male,
                          'Sexo',
                          sex,
                        ),
                        _Fact(Icons.cake_outlined, 'Idade', age),
                        _Fact(TaIcons.weightKg, 'Peso', weight),
                        _Fact(TaIcons.fence, 'Pasto', paddock),
                      ],
                    ),
                  ],
                  body: [
                    ..._actions(context, services, animal),
                    const SizedBox(height: TaSpace.lg),
                    Text('História', style: t.headlineMedium),
                    const SizedBox(height: TaSpace.sm),
                    FutureBuilder<TimelineResult>(
                      future: _timeline,
                      builder: (context, snapshot) =>
                          _history(context, services, snapshot.data),
                    ),
                    const SizedBox(height: TaSpace.lg),
                    OutlinedButton.icon(
                      key: const ValueKey('animal-details'),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 88),
                      ),
                      onPressed: () => setState(() {
                        _details = !_details;
                        if (!_details) return;
                        _identifiers ??= services.api.identifiers(
                          animal.animalId,
                        );
                        _relations ??= services.api.relations(animal.animalId);
                      }),
                      icon: Icon(
                        _details ? Icons.expand_less : Icons.expand_more,
                      ),
                      label: const Text('Detalhes técnicos'),
                    ),
                    if (_details) ...[
                      const SizedBox(height: TaSpace.sm),
                      _technical(context, services, animal),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _actions(
    BuildContext context,
    AppServices services,
    Animal animal,
  ) {
    if (!animal.isOnFarm) return const [];
    final auth = services.auth;
    Widget action(
      String id,
      IconData icon,
      String label,
      Widget Function() screen,
    ) => GuidedPicture(
      key: ValueKey('animal-action-$id'),
      icon: icon,
      label: label,
      selected: false,
      onTap: () => Navigator.of(
        context,
      ).push(MaterialPageRoute<void>(builder: (_) => screen())),
    );

    final actions = [
      if (_weighAccess.allows(auth))
        action(
          'weigh',
          TaIcons.scale,
          'Pesar',
          () => WeighingScreen(animal: animal),
        ),
      if (_vaccinateAccess.allows(auth))
        action(
          'vaccinate',
          TaIcons.needle,
          'Vacinar',
          () => VaccinationScreen(initialAnimal: animal),
        ),
      if (_moveAccess.allows(auth))
        action(
          'move',
          TaIcons.fence,
          'Mudar pasto',
          () => MoveScreen(animal: animal),
        ),
      if (reidentificationAccess.allows(auth))
        action(
          'swap',
          TaIcons.tag,
          'Trocar brinco',
          () => ReidentificationScreen(animal: animal),
        ),
      if (deathAccess.allows(auth))
        action(
          'death',
          TaIcons.skull,
          'Morreu',
          () => DeathScreen(animal: animal),
        ),
    ];
    if (actions.isEmpty) return const [];
    return [
      const SizedBox(height: TaSpace.lg),
      EqualHeightGrid(
        columnsFor: EqualHeightGrid.responsiveColumns,
        children: actions,
      ),
    ];
  }

  /// Junta o que veio do servidor com o que ainda está só no aparelho.
  Widget _history(
    BuildContext context,
    AppServices services,
    TimelineResult? result,
  ) {
    final t = Theme.of(context).textTheme;
    final server = result?.events ?? const <TraceEvent>[];
    final known = {for (final e in server) e.eventId};
    final entries = [
      ...server,
      for (final entry in services.outbox.entries)
        if (entry.envelope.animalId == widget.animal.animalId &&
            !known.contains(entry.eventId))
          TraceEvent(
            eventId: entry.eventId,
            kind: entry.kind,
            occurredAt: entry.envelope.occurredAt.toLocal(),
            syncState: entry.state,
            actor: '',
            detail: switch (entry.kind) {
              EventKind.weighing =>
                switch (entry.envelope.payload['weightKg']) {
                  final num kg => '${'$kg'.replaceAll('.', ',')} kg',
                  _ => null,
                },
              EventKind.vaccination =>
                entry.envelope.payload['productRef'] as String?,
              EventKind.fieldNotice =>
                entry.envelope.payload['kind'] as String?,
              EventKind.heatObserved =>
                entry.envelope.payload['sign'] as String?,
              _ => null,
            },
          ),
    ]..sort((a, b) => b.occurredAt.compareTo(a.occurredAt));

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (result == null)
          const Padding(
            padding: EdgeInsets.all(TaSpace.md),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (result.unreachable)
          TaCard(
            child: Row(
              children: [
                Icon(
                  Icons.cloud_off_outlined,
                  size: 40,
                  color: TaColors.inkSoft,
                ),
                const SizedBox(width: TaSpace.md),
                Expanded(
                  child: Text(
                    'Sem internet: não deu para ver a história antiga.',
                    style: t.bodyLarge,
                  ),
                ),
              ],
            ),
          )
        else if (entries.isEmpty)
          TaCard(child: Text('Nada anotado ainda.', style: t.bodyLarge)),
        for (final event in entries) ...[
          const SizedBox(height: TaSpace.sm),
          _HistoryRow(event, detail: _detailOf(services, event)),
        ],
      ],
    );
  }

  /// Só peso, vacina, aviso e cio têm detalhe que se entende no curral; a vacina
  /// pelo nome, nunca pelo código do catálogo.
  String? _detailOf(AppServices services, TraceEvent event) {
    final first = event.detail?.split(' · ').first;
    return switch (event.kind) {
      EventKind.weighing => first,
      EventKind.fieldNotice => NoticeKind.fromWire(first)?.label,
      EventKind.heatObserved => heatSignWords[first],
      EventKind.vaccination =>
        services.herd.vetProducts
            .where((p) => p.code == first)
            .firstOrNull
            ?.name,
      _ => null,
    };
  }

  Widget _technical(BuildContext context, AppServices services, Animal animal) {
    final mono = GoogleFonts.splineSansMono(fontSize: 13, color: TaColors.ink);
    Widget line(String text) => Padding(
      padding: const EdgeInsets.only(bottom: TaSpace.xs),
      child: Text(text, style: mono),
    );
    return TaCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (animal.officialAnimalId != null)
            line('SISBOV ${animal.officialAnimalId}'),
          if (animal.rfidCode.isNotEmpty) line('Chip ${animal.rfidCode}'),
          if (animal.secondaryRfidCode case final code?) line('Chip 2 $code'),
          line('ID ${animal.animalId}'),
          line('Raça ${animal.breed}'),
          if (animal.lot.isNotEmpty) line('Lote ${animal.lot}'),
          line(
            'GMD ${animal.gmdKgDay.toStringAsFixed(2).replaceAll('.', ',')} '
            'kg/dia',
          ),
          FutureBuilder<List<AnimalIdentifier>>(
            future: _identifiers,
            builder: (context, snapshot) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (snapshot.hasError) line('Brincos antigos: sem internet'),
                for (final i in snapshot.data ?? const <AnimalIdentifier>[])
                  line(
                    '${i.type == 'RFID_SECONDARY' ? 'Chip 2' : i.type} ${i.label} · '
                    '${i.active ? 'ativo' : 'inativo ${i.unlinkReason ?? ''}'}',
                  ),
              ],
            ),
          ),
          FutureBuilder<List<AnimalRelation>>(
            future: _relations,
            builder: (context, snapshot) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final r in snapshot.data ?? const <AnimalRelation>[])
                  line(
                    '${r.relation == 'DAM' ? 'Mãe' : 'Cria'} '
                    '${r.visualTagNumber}',
                  ),
              ],
            ),
          ),
          for (final entry in services.outbox.entries)
            if (entry.envelope.animalId == animal.animalId)
              line(
                'Registro ${entry.eventId}\nhash ${entry.envelope.payloadHash}',
              ),
        ],
      ),
    );
  }
}

typedef _Status = ({IconData icon, String label, String? detail, bool alert});

_Status _statusOf(Animal animal) {
  _Status of(
    IconData icon,
    String label, {
    String? detail,
    bool alert = true,
  }) => (icon: icon, label: label, detail: detail, alert: alert);
  return switch (animal.status) {
    LifecycleStatus.dead => of(TaIcons.skull, 'Morreu'),
    LifecycleStatus.slaughtered => of(Icons.block, 'Abatido'),
    LifecycleStatus.closed => of(TaIcons.gate, 'Saiu da fazenda'),
    LifecycleStatus.inTransit => of(TaIcons.truck, 'No embarque'),
    _ when animal.inWithdrawal => of(
      Icons.timer_outlined,
      'Em carência',
      detail:
          'Não pode ir para abate até ${_dayAndMonth(animal.withdrawalUntil!)}.',
    ),
    LifecycleStatus.quarantined => of(TaIcons.sickness, 'Em quarentena'),
    LifecycleStatus.active => of(TaIcons.barn, 'Na fazenda', alert: false),
  };
}

class _StatusBanner extends StatelessWidget {
  const _StatusBanner(this.status);
  final _Status status;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final color = status.alert ? TaColors.clay : TaColors.sage;
    return Container(
      padding: const EdgeInsets.all(TaSpace.md),
      decoration: BoxDecoration(
        color: status.alert ? TaColors.clayBg : TaColors.sageBg,
        borderRadius: const BorderRadius.all(TaRadius.rLg),
        border: Border.all(color: color, width: 3),
      ),
      child: Row(
        children: [
          Icon(status.icon, size: 56, color: color),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  status.label,
                  style: t.headlineMedium!.copyWith(color: color),
                ),
                if (status.detail != null)
                  Text(status.detail!, style: t.titleMedium),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact(this.icon, this.name, this.value);
  final IconData icon;
  final String name;
  final String value;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Semantics(
      label: '$name: $value',
      excludeSemantics: true,
      child: TaCard(
        padding: const EdgeInsets.all(TaSpace.sm),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 48, color: TaColors.pastureInk),
            Text(value, textAlign: TextAlign.center, style: t.titleLarge),
          ],
        ),
      ),
    );
  }
}

class _HistoryRow extends StatelessWidget {
  const _HistoryRow(this.event, {this.detail});
  final TraceEvent event;
  final String? detail;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final (icon, label) = _figure(event.kind);
    return TaCard(
      padding: const EdgeInsets.all(TaSpace.sm),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 48, color: TaColors.pastureInk),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: t.titleLarge),
                if (detail != null) Text(detail!, style: t.titleMedium),
                Text(
                  event.flagged
                      ? '${dayInWords(event.occurredAt)} · corrigido'
                      : dayInWords(event.occurredAt),
                  style: t.bodyLarge,
                ),
                const SizedBox(height: TaSpace.xs),
                SyncBadge(event.syncState),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

(IconData, String) _figure(EventKind kind) => switch (kind) {
  EventKind.registerAnimal => (TaIcons.cow, 'Cadastro'),
  EventKind.linkIdentifier => (TaIcons.tag, 'Brinco ou chip colocado'),
  EventKind.reidentification => (TaIcons.tag, 'Troca de brinco'),
  EventKind.correctRegistration => (Icons.edit_outlined, 'Cadastro corrigido'),
  EventKind.weighing => (TaIcons.scale, 'Peso'),
  EventKind.lotChange => (TaIcons.cow, 'Troca de lote'),
  EventKind.paddockChange => (TaIcons.fence, 'Mudou de pasto'),
  EventKind.vaccination => (TaIcons.needle, 'Vacina'),
  EventKind.exam => (TaIcons.bottle, 'Exame'),
  EventKind.diagnosis => (TaIcons.sickness, 'Doença'),
  EventKind.treatment => (TaIcons.pill, 'Remédio'),
  EventKind.withdrawalPeriod => (Icons.timer_outlined, 'Carência'),
  EventKind.quarantine => (TaIcons.sickness, 'Quarentena'),
  EventKind.release => (Icons.check_circle_outline, 'Liberado'),
  EventKind.calving => (TaIcons.calf, 'Parto'),
  EventKind.offspringLink => (TaIcons.calf, 'Bezerro'),
  EventKind.propertyEntry => (TaIcons.gate, 'Chegou na fazenda'),
  EventKind.propertyExit => (TaIcons.gate, 'Saiu da fazenda'),
  EventKind.shipmentDispatched => (TaIcons.truck, 'Embarque'),
  EventKind.shipmentReceived => (TaIcons.truck, 'Chegou do embarque'),
  EventKind.gtaRegistered => (Icons.description_outlined, 'Guia de trânsito'),
  EventKind.death => (TaIcons.skull, 'Morreu'),
  EventKind.shipmentCancelled => (Icons.block, 'Embarque cancelado'),
  EventKind.shipmentCheckpoint => (TaIcons.truck, 'Aviso da viagem'),
  EventKind.bodyScore => (TaIcons.cow, 'Nota do corpo'),
  EventKind.dietChange => (TaIcons.trough, 'Troca de comida'),
  EventKind.documentAttached => (Icons.description_outlined, 'Papel guardado'),
  EventKind.breeding => (TaIcons.calf, 'Cobertura'),
  EventKind.insemination => (TaIcons.calf, 'Inseminação'),
  EventKind.pregnancyCheck => (TaIcons.calf, 'Exame de prenhez'),
  EventKind.slaughter => (Icons.block, 'Abate'),
  EventKind.carcassCreated => (TaIcons.weightKg, 'Carcaça'),
  EventKind.fieldNotice => (Icons.campaign_outlined, 'Aviso do campo'),
  EventKind.troughReading => (TaIcons.trough, 'Leitura de cocho'),
  EventKind.paddockCount => (TaIcons.cow, 'Contagem do pasto'),
  EventKind.paddockRound => (TaIcons.fence, 'Ronda do pasto'),
  EventKind.rainReading => (Icons.water_drop, 'Chuva'),
  EventKind.heatObserved => (Icons.local_fire_department_outlined, 'Cio'),
  EventKind.weaning => (TaIcons.calf, 'Desmame'),
  EventKind.supplyPlaced => (TaIcons.trough, 'Sal ou ração'),
  EventKind.corrected => (Icons.event_note_outlined, 'Anotação'),
};

const _months = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

String _dayAndMonth(DateTime date) =>
    '${date.day} de ${_months[date.month - 1]}';

/// "hoje", "ontem", "12 de março" (com o ano quando não é o atual).
String dayInWords(DateTime date, {DateTime? now}) {
  final today = now ?? DateTime.now();
  bool same(DateTime other) =>
      date.year == other.year &&
      date.month == other.month &&
      date.day == other.day;
  if (same(today)) return 'hoje';
  if (same(DateTime(today.year, today.month, today.day - 1))) return 'ontem';
  return date.year == today.year
      ? _dayAndMonth(date)
      : '${_dayAndMonth(date)} de ${date.year}';
}
