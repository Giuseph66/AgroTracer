import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/sync/outbox.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import '../areas/move_screen.dart' show PaddockChoice;

const _fieldRoles = {'OPER', 'PROD', 'TECN', 'VETE'};

/// Contar o pasto e fazer a ronda: a equipe da fazenda, onde há pasto no plano.
const paddockRoutineAccess = UiAccess(
  permissions: {'field.operate', 'health.apply'},
  roles: _fieldRoles,
  legacyRoles: _fieldRoles,
  area: 'HERD',
  creates: 'PADDOCKS',
);

const rainAccess = UiAccess(
  permissions: {'field.operate', 'health.apply'},
  roles: _fieldRoles,
  legacyRoles: _fieldRoles,
  area: 'HERD',
);

/// Lista de pastos do aparelho como passo da pergunta.
GuidedStep _paddockStep(
  AppServices services, {
  required String? chosen,
  required ValueChanged<String> onChoose,
}) {
  final paddocks = services.herd.paddocks;
  return GuidedStep(
    question: 'Qual pasto?',
    hint: paddocks.isEmpty
        ? 'A lista de pastos não chegou neste aparelho.'
        : null,
    canAdvance: paddocks.any((p) => p.id == chosen),
    blockedReason: 'Toque no pasto.',
    builder: (_) => GuidedList(
      children: [
        for (final paddock in paddocks)
          PaddockChoice(
            key: ValueKey('field-paddock-${paddock.id}'),
            paddock: paddock,
            services: services,
            selected: paddock.id == chosen,
            onTap: () => onChoose(paddock.id),
          ),
      ],
    ),
  );
}

Paddock? _paddockOf(AppServices services, String? id) =>
    services.herd.paddocks.where((p) => p.id == id).firstOrNull;

/// Fim de um registro de rotina: o que foi anotado e o próximo.
void _done(
  BuildContext context, {
  required String title,
  required String message,
  required IconData icon,
  required String again,
  required WidgetBuilder next,
}) => Navigator.of(context).pushReplacement(
  MaterialPageRoute<void>(
    builder: (done) => GuidedDoneScreen(
      title: title,
      message: message,
      picture: Icon(icon, size: 96, color: TaColors.ink),
      againLabel: again,
      againIcon: icon,
      onAgain: () => Navigator.of(
        done,
      ).pushReplacement(MaterialPageRoute<void>(builder: next)),
    ),
  ),
);

/// Contar o pasto: digita quantos viu e o aparelho diz se bateu.
class CountScreen extends StatefulWidget {
  const CountScreen({super.key});

  @override
  State<CountScreen> createState() => _CountScreenState();
}

class _CountScreenState extends State<CountScreen> {
  String? _paddockId;
  String _counted = '';
  bool _saved = false;

  /// A conta é do aparelho: quem conta não escolhe um resultado que o número
  /// desmente (a API recusaria).
  static (String wire, String label, IconData icon) _compare(
    int counted,
    int expected,
  ) => switch (counted - expected) {
    0 => ('OK', 'Bateu', Icons.check_circle_outline),
    < 0 => (
      'MISSING',
      'Faltou ${expected - counted}',
      Icons.remove_circle_outline,
    ),
    _ => ('EXTRA', 'Sobrou ${counted - expected}', Icons.add_circle_outline),
  };

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) {
        final paddock = _paddockOf(services, _paddockId);
        final expected = paddock?.animalCount ?? 0;
        final should = 'O cadastro diz $expected neste pasto.';
        final (wire, label, icon) = _compare(
          int.tryParse(_counted) ?? 0,
          expected,
        );
        return GuidedSteps(
          title: 'Contar o pasto',
          finishLabel: 'Mandar contagem',
          finishIcon: Icons.check,
          onFinish: _save,
          steps: [
            _paddockStep(
              services,
              chosen: _paddockId,
              onChoose: (id) => setState(() => _paddockId = id),
            ),
            GuidedStep(
              question: 'Quantos você viu?',
              canAdvance: _counted.isNotEmpty,
              blockedReason: 'Digite quantos viu.',
              builder: (_) => NumberEntry(
                value: _counted,
                maxLength: 5,
                onChanged: (v) => setState(() => _counted = v),
              ),
            ),
            GuidedStep(
              question: 'Está certo?',
              hint: should,
              speech: 'Você viu $_counted. $should $label. Está certo?',
              builder: (context) => Column(
                key: ValueKey('count-$wire'),
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'Você viu $_counted',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.headlineMedium,
                  ),
                  const SizedBox(height: TaSpace.lg),
                  Icon(
                    icon,
                    size: 112,
                    color: wire == 'OK' ? TaColors.sage : TaColors.clay,
                  ),
                  const SizedBox(height: TaSpace.sm),
                  Text(
                    label,
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.displayLarge,
                  ),
                ],
              ),
            ),
          ],
        );
      },
    );
  }

  void _save() {
    final services = Services.of(context);
    final paddock = _paddockOf(services, _paddockId);
    final counted = int.tryParse(_counted);
    if (_saved || paddock == null || counted == null) return;
    _saved = true;
    final (wire, label, _) = _compare(counted, paddock.animalCount);
    services.outbox.enqueue(
      kind: EventKind.paddockCount,
      subjectId: paddock.id,
      subjectType: 'PADDOCK',
      subjectLabel: paddock.name,
      payload: {
        'paddockId': paddock.id,
        'counted': counted,
        'expected': paddock.animalCount,
        'result': wire,
      },
    );
    _done(
      context,
      title: 'Contagem anotada',
      message: '${paddock.name}: $counted. $label. Sobe quando tiver internet.',
      icon: TaIcons.cow,
      again: 'Contar outro pasto',
      next: (_) => const CountScreen(),
    );
  }
}

/// Ronda do pasto: água, cocho e cerca. O que estiver ruim vira aviso do campo.
class RoundScreen extends StatefulWidget {
  const RoundScreen({super.key});

  @override
  State<RoundScreen> createState() => _RoundScreenState();
}

/// Item olhado na ronda e o aviso que ele vira quando está ruim.
const _roundItems = [
  ('water', 'Como está a água?', 'Água', Icons.water_drop, 'NO_WATER'),
  ('trough', 'Como está o cocho?', 'Cocho', TaIcons.trough, 'OTHER'),
  ('fence', 'Como está a cerca?', 'Cerca', TaIcons.fence, 'BROKEN_FENCE'),
];

class _RoundScreenState extends State<RoundScreen> {
  String? _paddockId;
  final _state = <String, String>{};
  bool _saved = false;

  static String _word(String? state) => state == 'BAD' ? 'ruim' : 'boa';

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) => GuidedSteps(
        title: 'Ronda do pasto',
        finishLabel: 'Mandar ronda',
        finishIcon: Icons.check,
        onFinish: _save,
        steps: [
          _paddockStep(
            services,
            chosen: _paddockId,
            onChoose: (id) => setState(() => _paddockId = id),
          ),
          for (final (key, question, _, icon, _) in _roundItems)
            GuidedStep(
              question: question,
              canAdvance: _state.containsKey(key),
              blockedReason: 'Toque em Boa ou Ruim.',
              builder: (_) => GuidedList(
                children: [
                  Icon(icon, size: 80, color: TaColors.ink),
                  for (final (wire, label, face) in const [
                    ('GOOD', 'Boa', Icons.thumb_up_outlined),
                    ('BAD', 'Ruim', Icons.thumb_down_outlined),
                  ])
                    GuidedChoice(
                      key: ValueKey('round-$key-$wire'),
                      // "Cocho" é palavra de outro gênero.
                      label: key == 'trough' && wire == 'GOOD' ? 'Bom' : label,
                      leading: Icon(face, size: 40, color: TaColors.ink),
                      selected: _state[key] == wire,
                      onTap: () => setState(() => _state[key] = wire),
                    ),
                ],
              ),
            ),
          GuidedStep(
            question: 'Está certo?',
            speech: [
              _paddockOf(services, _paddockId)?.name ?? '',
              for (final (key, _, name, _, _) in _roundItems)
                '$name ${_word(_state[key])}',
            ].join('. '),
            builder: (context) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final (key, _, name, icon, _) in _roundItems)
                  ListTile(
                    leading: Icon(icon, size: 40, color: TaColors.ink),
                    title: Text(
                      key == 'trough' && _state[key] == 'GOOD'
                          ? '$name bom'
                          : '$name ${_word(_state[key])}',
                      style: Theme.of(context).textTheme.headlineMedium,
                    ),
                  ),
                if (_state.containsValue('BAD'))
                  Text(
                    'O que está ruim vira aviso para quem cuida.',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  void _save() {
    final services = Services.of(context);
    final paddock = _paddockOf(services, _paddockId);
    if (_saved || paddock == null || _state.length < _roundItems.length) return;
    _saved = true;
    final farm = services.outbox.identity.propertyId;
    final bad = [
      for (final (key, _, name, _, notice) in _roundItems)
        if (_state[key] == 'BAD') (name, notice),
    ];
    // Ronda e avisos entram juntos: ou tudo, ou nada.
    services.outbox.enqueueAll([
      EventDraft(
        kind: EventKind.paddockRound,
        subjectId: paddock.id,
        subjectType: 'PADDOCK',
        subjectLabel: paddock.name,
        payload: {'paddockId': paddock.id, ..._state},
      ),
      for (final (name, notice) in bad)
        EventDraft(
          kind: EventKind.fieldNotice,
          subjectId: farm,
          subjectType: 'PROPERTY',
          subjectLabel: paddock.name,
          payload: {
            'kind': notice,
            'paddockId': paddock.id,
            if (notice == 'OTHER') 'note': '$name ruim na ronda',
          },
        ),
    ]);
    _done(
      context,
      title: 'Ronda anotada',
      message: bad.isEmpty
          ? '${paddock.name}: tudo bom.'
          : '${paddock.name}: ${bad.length == 1 ? '1 aviso' : '${bad.length} avisos'} para quem cuida.',
      icon: TaIcons.fence,
      again: 'Outro pasto',
      next: (_) => const RoundScreen(),
    );
  }
}

/// Chuva do dia em milímetros, como no pluviômetro.
class RainScreen extends StatefulWidget {
  const RainScreen({super.key});

  @override
  State<RainScreen> createState() => _RainScreenState();
}

class _RainScreenState extends State<RainScreen> {
  String _mm = '';

  /// 0 hoje, 1 ontem.
  int? _daysAgo;
  bool _saved = false;

  @override
  Widget build(BuildContext context) {
    final value = int.tryParse(_mm);
    final valid = value != null && value <= 500;
    final day = _daysAgo == 1 ? 'ontem' : 'hoje';
    return GuidedSteps(
      title: 'Chuva',
      finishLabel: 'Anotar chuva',
      finishIcon: Icons.water_drop,
      onFinish: _save,
      steps: [
        GuidedStep(
          question: 'Quantos milímetros?',
          canAdvance: valid,
          blockedReason: value == null
              ? 'Digite o número do pluviômetro.'
              : 'Vai até 500.',
          builder: (_) => NumberEntry(
            value: _mm,
            unit: 'mm',
            maxLength: 3,
            onChanged: (v) => setState(() => _mm = v),
          ),
        ),
        GuidedStep(
          question: 'Choveu quando?',
          hint: 'Se já anotaram esse dia, vale o número novo.',
          speech:
              '$_mm milímetros. Choveu quando? Hoje ou ontem? '
              'Se já anotaram esse dia, vale o número novo.',
          canAdvance: _daysAgo != null,
          blockedReason: 'Toque em Hoje ou Ontem.',
          builder: (context) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '$_mm mm${_daysAgo == null ? '' : ' $day'}',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.displayMedium,
              ),
              const SizedBox(height: TaSpace.md),
              GuidedList(
                children: [
                  for (final (ago, label) in const [(0, 'Hoje'), (1, 'Ontem')])
                    GuidedChoice(
                      key: ValueKey('rain-day-$ago'),
                      label: label,
                      selected: _daysAgo == ago,
                      onTap: () => setState(() => _daysAgo = ago),
                    ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }

  void _save() {
    final services = Services.of(context);
    final mm = int.tryParse(_mm);
    if (_saved || mm == null || mm > 500 || _daysAgo == null) return;
    _saved = true;
    final now = DateTime.now();
    final farm = services.outbox.identity.propertyId;
    services.outbox.enqueue(
      kind: EventKind.rainReading,
      subjectId: farm,
      subjectType: 'PROPERTY',
      subjectLabel: 'Chuva de $mm mm',
      // Ontem entra ao meio-dia: a data não muda com o fuso.
      occurredAt: _daysAgo == 0
          ? null
          : DateTime(now.year, now.month, now.day - 1, 12),
      payload: {'mm': mm},
    );
    _done(
      context,
      title: 'Chuva anotada',
      message: '$mm mm. Sobe quando tiver internet.',
      icon: Icons.water_drop,
      again: 'Anotar outro dia',
      next: (_) => const RainScreen(),
    );
  }
}

/// O que foi posto no cocho, em sacos. A nota de como o cocho estava é outra
/// coisa: a leitura de cocho.
class SupplyScreen extends StatefulWidget {
  const SupplyScreen({super.key});

  @override
  State<SupplyScreen> createState() => _SupplyScreenState();
}

const _products = [
  ('SALT', 'Sal', Icons.grain),
  ('FEED', 'Ração', TaIcons.grass),
  ('OTHER', 'Outro', TaIcons.trough),
];

class _SupplyScreenState extends State<SupplyScreen> {
  String? _paddockId;
  String? _product;
  String _sacks = '';
  bool _saved = false;

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final sacks = int.tryParse(_sacks);
    final valid = sacks != null && sacks >= 1 && sacks <= 500;
    final name = _products.where((p) => p.$1 == _product).firstOrNull?.$2;
    final amount = sacks == 1 ? '1 saco' : '$_sacks sacos';
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) {
        final paddock = _paddockOf(services, _paddockId);
        return GuidedSteps(
          title: 'Sal ou ração',
          finishLabel: 'Anotar no cocho',
          finishIcon: Icons.check,
          onFinish: _save,
          steps: [
            _paddockStep(
              services,
              chosen: _paddockId,
              onChoose: (id) => setState(() => _paddockId = id),
            ),
            GuidedStep(
              question: 'O que você pôs?',
              canAdvance: _product != null,
              blockedReason: 'Toque em Sal, Ração ou Outro.',
              builder: (_) => GuidedList(
                children: [
                  for (final (wire, label, icon) in _products)
                    GuidedChoice(
                      key: ValueKey('supply-$wire'),
                      label: label,
                      leading: Icon(icon, size: 40, color: TaColors.ink),
                      selected: _product == wire,
                      onTap: () => setState(() => _product = wire),
                    ),
                ],
              ),
            ),
            GuidedStep(
              question: 'Quantos sacos?',
              canAdvance: valid,
              blockedReason: sacks == null
                  ? 'Digite quantos sacos.'
                  : 'Vai de 1 a 500.',
              builder: (_) => NumberEntry(
                value: _sacks,
                unit: _sacks == '1' ? 'saco' : 'sacos',
                maxLength: 3,
                onChanged: (v) => setState(() => _sacks = v),
              ),
            ),
            GuidedStep(
              question: 'Está certo?',
              speech: '${paddock?.name}. $name. $amount.',
              builder: (context) => Text(
                '${paddock?.name}\n$name\n$amount',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.displayMedium,
              ),
            ),
          ],
        );
      },
    );
  }

  void _save() {
    final services = Services.of(context);
    final paddock = _paddockOf(services, _paddockId);
    final sacks = int.tryParse(_sacks);
    if (_saved || paddock == null || _product == null || sacks == null) return;
    _saved = true;
    services.outbox.enqueue(
      kind: EventKind.supplyPlaced,
      subjectId: paddock.id,
      subjectType: 'PADDOCK',
      subjectLabel: paddock.name,
      payload: {'paddockId': paddock.id, 'product': _product, 'sacks': sacks},
    );
    _done(
      context,
      title: 'Cocho anotado',
      message: '${paddock.name}. Sobe quando tiver internet.',
      icon: TaIcons.trough,
      again: 'Outro cocho',
      next: (_) => const SupplyScreen(),
    );
  }
}
