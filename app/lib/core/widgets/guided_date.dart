import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';

import '../theme/tokens.dart';
import 'equal_height_grid.dart';
import 'guided.dart';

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

const _weekdays = [
  'domingo',
  'segunda',
  'terça',
  'quarta',
  'quinta',
  'sexta',
  'sábado',
];

/// Escolha de um dia que já passou: ano, mês e dia na mesma tela, cada um com
/// um toque. Sem setas para andar mês a mês e sem dia que ainda não chegou.
/// Devolve nulo se a pessoa voltar sem escolher.
Future<DateTime?> pickGuidedDate(
  BuildContext context, {
  required String title,
  required String question,
  required DateTime initial,
  required DateTime first,
}) => Navigator.of(context).push<DateTime>(
  MaterialPageRoute(
    builder: (_) => GuidedDateScreen(
      title: title,
      question: question,
      initial: initial,
      first: first,
    ),
  ),
);

class GuidedDateScreen extends StatefulWidget {
  const GuidedDateScreen({
    super.key,
    required this.title,
    required this.question,
    required this.initial,
    required this.first,
  });

  final String title;
  final String question;
  final DateTime initial;
  final DateTime first;

  @override
  State<GuidedDateScreen> createState() => _GuidedDateScreenState();
}

class _GuidedDateScreenState extends State<GuidedDateScreen> {
  static const _recentYears = 3;

  final _today = DateUtils.dateOnly(DateTime.now());
  late int _year = widget.initial.year;
  late int _month = widget.initial.month;
  late int? _day = widget.initial.day;
  late bool _allYears = _year <= _today.year - _recentYears;

  bool _monthExists(int month) =>
      !DateTime(_year, month).isAfter(_today) &&
      !DateTime(
        _year,
        month,
        DateUtils.getDaysInMonth(_year, month),
      ).isBefore(widget.first);

  bool _dayExists(int day) {
    final date = DateTime(_year, _month, day);
    return !date.isAfter(_today) && !date.isBefore(widget.first);
  }

  void _go({int? year, int? month}) {
    HapticFeedback.selectionClick();
    setState(() {
      _year = year ?? _year;
      _month = month ?? _month;
      // Mês que ainda não chegou neste ano: volta para o último que existe.
      while (!_monthExists(_month) && _month > 1) {
        _month--;
      }
      final day = _day;
      if (day != null &&
          (day > DateUtils.getDaysInMonth(_year, _month) || !_dayExists(day))) {
        _day = null;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final day = _day;
    final chosen = day == null ? null : DateTime(_year, _month, day);
    final words = chosen == null
        ? null
        : '${_weekdays[chosen.weekday % 7]}, $day de ${_months[_month - 1]}';
    final years = [
      for (var y = _today.year; y >= widget.first.year; y--)
        if (_allYears || y > _today.year - _recentYears) y,
    ];
    return GuidedPage(
      title: widget.title,
      question: widget.question,
      speech:
          '${widget.question} Toque no ano, no mês e no dia. '
          '${words == null ? '' : 'Marcado: $words de $_year.'}',
      footer: FilledButton.icon(
        key: const ValueKey('date-use'),
        style: FilledButton.styleFrom(minimumSize: const Size(0, 72)),
        onPressed: chosen == null
            ? null
            : () => Navigator.of(context).pop(chosen),
        icon: const Icon(Icons.check),
        label: Text(
          words == null
              ? 'Toque no dia'
              : 'Usar $words${_year == _today.year ? '' : ' de $_year'}',
        ),
      ),
      children: [
        EqualHeightGrid(
          columnsFor: (width) => _columns(context, width, 4),
          spacing: TaSpace.sm,
          children: [
            for (final year in years)
              _Cell(
                key: ValueKey('date-year-$year'),
                label: '$year',
                selected: year == _year,
                onTap: () => _go(year: year),
              ),
            if (!_allYears && widget.first.year <= _today.year - _recentYears)
              _Cell(
                key: const ValueKey('date-older'),
                label: 'Antes',
                spoken: 'Anos mais antigos',
                selected: false,
                onTap: () => setState(() => _allYears = true),
              ),
          ],
        ),
        const SizedBox(height: TaSpace.md),
        EqualHeightGrid(
          columnsFor: (width) => _columns(context, width, 4),
          spacing: TaSpace.sm,
          children: [
            for (var month = 1; month <= 12; month++)
              _Cell(
                key: ValueKey('date-month-$month'),
                label: toBeginningOfSentenceCase(
                  _months[month - 1].substring(0, 3),
                ),
                spoken: _months[month - 1],
                selected: month == _month,
                onTap: _monthExists(month) ? () => _go(month: month) : null,
              ),
          ],
        ),
        const SizedBox(height: TaSpace.md),
        Text(
          '${toBeginningOfSentenceCase(_months[_month - 1])} de $_year',
          textAlign: TextAlign.center,
          style: t.titleLarge,
        ),
        const SizedBox(height: TaSpace.xs),
        // Sete colunas sempre: é o desenho do calendário de parede. O número
        // encolhe para caber em vez de a semana quebrar.
        Row(
          children: [
            for (final name in _weekdays)
              Expanded(
                child: ExcludeSemantics(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      name.substring(0, 3),
                      style: t.bodySmall!.copyWith(
                        color: TaColors.inkSoft,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: TaSpace.xs),
        for (final week in _weeks())
          Padding(
            padding: const EdgeInsets.only(bottom: TaSpace.xs),
            child: Row(
              children: [
                for (final day in week)
                  Expanded(
                    child: day == null
                        ? const SizedBox.shrink()
                        : Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 2),
                            child: _Cell(
                              key: ValueKey('date-day-$day'),
                              label: '$day',
                              spoken: '$day de ${_months[_month - 1]}',
                              selected: day == _day,
                              onTap: _dayExists(day)
                                  ? () {
                                      HapticFeedback.selectionClick();
                                      setState(() => _day = day);
                                    }
                                  : null,
                            ),
                          ),
                  ),
              ],
            ),
          ),
      ],
    );
  }

  static int _columns(BuildContext context, double width, int most) =>
      (width / MediaQuery.textScalerOf(context).scale(76)).floor().clamp(
        2,
        most,
      );

  /// Semanas de domingo a sábado; nulo é casa vazia.
  List<List<int?>> _weeks() {
    final blank = DateTime(_year, _month).weekday % 7;
    final days = DateUtils.getDaysInMonth(_year, _month);
    return [
      for (var start = 1 - blank; start <= days; start += 7)
        [
          for (var day = start; day < start + 7; day++)
            day >= 1 && day <= days ? day : null,
        ],
    ];
  }
}

/// Casa do calendário. Marcada: amarela, borda grossa e "selecionado" no
/// leitor de tela. Sem [onTap], é um dia que não se pode escolher.
class _Cell extends StatelessWidget {
  const _Cell({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.spoken,
  });

  final String label;
  final String? spoken;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final enabled = onTap != null;
    const radius = BorderRadius.all(TaRadius.rSm);
    return Semantics(
      button: true,
      enabled: enabled,
      selected: selected,
      label: spoken ?? label,
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: selected
            ? TaColors.tagYellow
            : (enabled ? TaColors.paper : Colors.transparent),
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: selected
              ? BorderSide(color: TaColors.stamp, width: 3)
              : enabled
              ? BorderSide(color: TaColors.edge, width: 1.5)
              : BorderSide.none,
        ),
        child: InkWell(
          borderRadius: radius,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Center(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  label,
                  style: t.titleMedium!.copyWith(
                    color: selected
                        ? TaColors.stamp
                        : enabled
                        ? TaColors.ink
                        : TaColors.inkSoft.withValues(alpha: .55),
                    fontWeight: selected ? FontWeight.w900 : FontWeight.w600,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
