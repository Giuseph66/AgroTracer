import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../data/field_events.dart';
import '../../domain/models.dart';
import '../areas/area_mapping.dart';
import '../areas/move_screen.dart' show PaddockChoice;
import '../weighing/weighing_screen.dart' show formatKg;
import 'trough_data.dart';
import 'trough_picture.dart';

const _troughRoles = {'OPER', 'PROD', 'TECN', 'VETE'};

/// Quem dá nota ao cocho: a equipe da fazenda e o veterinário.
const troughAccess = UiAccess(
  permissions: {'field.operate', 'health.apply'},
  roles: _troughRoles,
  legacyRoles: _troughRoles,
  area: 'TROUGH',
  creates: 'TROUGH',
);

/// O que a nota manda fazer com o trato, em palavras.
String troughAdvice(num? adjustPct) {
  if (adjustPct == null) return 'Não mexa no trato. Confira a leitura.';
  if (adjustPct == 0) return 'Trato igual.';
  final pct = troughScoreText(adjustPct.abs());
  return adjustPct > 0 ? 'Aumentar o trato $pct%.' : 'Diminuir o trato $pct%.';
}

/// Leitura de cocho: qual pasto, como está, quanto de trato, conferir. É uma
/// ronda: gravou, a tela oferece o próximo pasto.
class TroughScreen extends StatefulWidget {
  const TroughScreen({super.key, this.paddockId});

  /// Pasto que a pessoa aceitou como próximo: pula a pergunta "qual".
  final String? paddockId;

  @override
  State<TroughScreen> createState() => _TroughScreenState();
}

class _TroughScreenState extends State<TroughScreen> {
  TroughBoard _board = const TroughBoard();
  bool _started = false;
  bool _saved = false;

  /// Veio pronto da ronda; "Outro pasto" devolve a pergunta.
  late bool _given = widget.paddockId != null;
  late String? _paddockId = widget.paddockId;
  TroughGrade? _grade;

  /// A hora em que a nota foi dada: é ela que diz se foi de manhã, à tarde ou
  /// à noite, na conferência e no registro.
  DateTime? _readAt;
  String _kg = '';

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (troughAccess.allows(Services.of(context).auth)) unawaited(_load());
  }

  Future<void> _load() async {
    final reader = TroughReader(Services.of(context));
    final old = await reader.cached();
    if (mounted) setState(() => _board = old);
    final fresh = await reader.fetch();
    if (mounted) setState(() => _board = fresh);
  }

  Map<String, Map<String, num>> _today(AppServices services) => _board.today(
    services.outbox.entries,
    services.herd.propertyId,
    DateTime.now(),
  );

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    if (!troughAccess.allows(services.auth)) {
      return const _Blocked(
        'Não dá para ler o cocho',
        'Sua conta não tem liberação para isso.',
      );
    }
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) => _build(context, services),
    );
  }

  Widget _build(BuildContext context, AppServices services) {
    final herd = services.herd;
    final paddocks = herd.paddocks;
    if (paddocks.isEmpty) {
      return herd.loadedFromServer
          ? const _Blocked('Nenhum pasto cadastrado', 'Pasto se cria no site.')
          : const _Blocked(
              'Os pastos não chegaram',
              'Ligue a internet uma vez para baixar.',
            );
    }
    final today = _today(services);
    final paddock = paddocks.where((p) => p.id == _paddockId).firstOrNull;
    final grade = _grade;
    final moment = TroughMoment.at(_readAt ?? DateTime.now());
    final kg = parsePadNumber(_kg);

    return GuidedSteps(
      title: 'Ler o cocho',
      finishLabel: 'Gravar nota',
      finishIcon: Icons.check,
      onFinish: () => _record(services, paddock!, grade!, moment, kg),
      steps: [
        if (!_given || paddock == null)
          GuidedStep(
            question: 'Qual pasto?',
            hint: _countWords(services, today),
            canAdvance: paddock != null,
            blockedReason: 'Toque no pasto.',
            builder: (_) => GuidedList(
              children: [
                for (final p in paddocks)
                  PaddockChoice(
                    key: ValueKey('trough-paddock-${p.id}'),
                    paddock: p,
                    services: services,
                    selected: p.id == _paddockId,
                    note: _readWords(today[p.id]),
                    figure: switch (_latest(today[p.id])) {
                      final score? => TroughPicture(score: score, width: 64),
                      null => null,
                    },
                    onTap: () => setState(() => _paddockId = p.id),
                  ),
              ],
            ),
          ),
        GuidedStep(
          question: 'Como está o cocho?',
          hint: paddock?.name,
          speech: [
            ?paddock?.name,
            'Como está o cocho?',
            for (final g in _board.scale) '${g.scoreText}: ${g.label}.',
          ].join(' '),
          canAdvance: grade != null && paddock != null,
          blockedReason: 'Toque na figura igual.',
          builder: (context) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              EqualHeightGrid(
                // Letra do sistema grande: menos colunas, para a palavra não
                // quebrar.
                columnsFor: (width) =>
                    (width / MediaQuery.textScalerOf(context).scale(150))
                        .floor()
                        .clamp(1, isWideScreen(context) ? 3 : 2),
                children: [
                  for (final g in _board.scale)
                    GuidedPicture(
                      key: ValueKey('trough-score-${g.score}'),
                      picture: TroughPicture(
                        score: g.score,
                        width: 112,
                        onYellow: g.score == grade?.score,
                      ),
                      label: g.scoreText,
                      detail: g.label,
                      selected: g.score == grade?.score,
                      onTap: () => setState(() {
                        _grade = g;
                        _readAt = DateTime.now();
                      }),
                    ),
                ],
              ),
              if (_given) ...[
                const SizedBox(height: TaSpace.md),
                OutlinedButton.icon(
                  key: const ValueKey('trough-other'),
                  onPressed: () => setState(() {
                    _given = false;
                    _paddockId = null;
                    _grade = null;
                  }),
                  icon: const Icon(TaIcons.fence),
                  label: const Text('Outro pasto'),
                ),
              ],
            ],
          ),
        ),
        GuidedStep(
          question: 'Quanto de trato?',
          hint: 'Em quilos. Se não sabe, toque em Próximo.',
          builder: (_) => GuidedSplit(
            lead: [
              NumberDisplay(value: _kg, unit: 'kg'),
              const SizedBox(height: TaSpace.md),
            ],
            body: [
              NumberPad(
                value: _kg,
                decimal: true,
                compact: true,
                maxLength: 7,
                onChanged: (value) => setState(() => _kg = value),
              ),
            ],
          ),
        ),
        GuidedStep(
          question: 'Está certo?',
          speech: [
            '${paddock?.name}, ${moment.words}.',
            'Nota ${grade?.scoreText}: ${grade?.label}.',
            if (kg != null) '${formatKg(kg)} quilos de trato.',
            troughAdvice(grade?.adjustPct),
            'Está certo?',
          ].join(' '),
          canAdvance: grade != null && paddock != null,
          builder: (context) {
            final t = Theme.of(context).textTheme;
            Widget line(String text, TextStyle style) =>
                Text(text, textAlign: TextAlign.center, style: style);
            return Column(
              children: [
                line(paddock?.name ?? '', t.displayMedium!),
                line('Hoje ${moment.words}', t.titleLarge!),
                const SizedBox(height: TaSpace.md),
                if (grade != null) ...[
                  TroughPicture(score: grade.score, width: 200, pour: true),
                  line(
                    grade.scoreText,
                    t.displayLarge!.copyWith(fontSize: 72, height: 1.1),
                  ),
                  line(grade.label, t.titleLarge!),
                  const SizedBox(height: TaSpace.md),
                  if (kg != null)
                    line('${formatKg(kg)} kg de trato', t.titleLarge!),
                  line(
                    troughAdvice(grade.adjustPct),
                    t.titleLarge!.copyWith(color: TaColors.amber),
                  ),
                ],
              ],
            );
          },
        ),
      ],
    );
  }

  /// Pastos da ronda: os que têm gado; sem o rebanho no aparelho, todos.
  List<Paddock> _round(AppServices services) {
    final all = services.herd.paddocks;
    final busy = all.where((p) => animalsIn(services.herd, p) > 0).toList();
    return busy.isEmpty ? all : busy;
  }

  String _countWords(
    AppServices services,
    Map<String, Map<String, num>> today,
  ) {
    final round = _round(services);
    final read = round.where((p) => today.containsKey(p.id)).length;
    return '$read de ${round.length} ${round.length == 1 ? 'lido' : 'lidos'} hoje.';
  }

  static num? _latest(Map<String, num>? read) {
    num? last;
    for (final m in TroughMoment.values) {
      last = read?[m.wireName] ?? last;
    }
    return last;
  }

  static String? _readWords(Map<String, num>? read) {
    final parts = [
      for (final m in TroughMoment.values)
        if (read?[m.wireName] case final score?)
          '${troughScoreText(score)} ${m.words}',
    ];
    return parts.isEmpty ? null : 'Nota ${parts.join(', ')}';
  }

  void _record(
    AppServices services,
    Paddock paddock,
    TroughGrade grade,
    TroughMoment moment,
    double? kg,
  ) {
    if (_saved) return;
    _saved = true;
    recordFieldEvents(services, [
      troughEvent(
        paddock,
        score: grade.score,
        meaning: grade.label,
        adjustPct: grade.adjustPct,
        moment: moment.wireName,
        offeredKg: kg,
        occurredAt: _readAt,
      ),
    ]);
    unawaited(services.sync.sync());

    final today = _today(services);
    // O próximo depois deste, na ordem da lista, ainda sem nota neste horário.
    final round = _round(services);
    final here = round.indexWhere((p) => p.id == paddock.id) + 1;
    final next = [...round.skip(here), ...round.take(here)]
        .where((p) => !(today[p.id]?.containsKey(moment.wireName) ?? false))
        .firstOrNull;

    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (done) => GuidedDoneScreen(
          title: 'Nota anotada',
          message: [
            '${paddock.name}: nota ${grade.scoreText}.',
            troughAdvice(grade.adjustPct),
            _countWords(services, today),
            if (next != null) 'Agora: ${next.name}.',
          ].join(' '),
          picture: TroughPicture(score: grade.score, width: 160),
          againLabel: next == null ? 'Ler outro cocho' : 'Ler ${next.name}',
          againIcon: next == null ? TaIcons.trough : Icons.arrow_forward,
          onAgain: () => Navigator.of(done).pushReplacement(
            MaterialPageRoute<void>(
              builder: (_) => TroughScreen(paddockId: next?.id),
            ),
          ),
        ),
      ),
    );
  }
}

class _Blocked extends StatelessWidget {
  const _Blocked(this.question, this.hint);

  final String question;
  final String hint;

  @override
  Widget build(BuildContext context) => GuidedPage(
    title: 'Ler o cocho',
    question: question,
    hint: hint,
    children: [Icon(TaIcons.trough, size: 140, color: TaColors.inkSoft)],
  );
}
