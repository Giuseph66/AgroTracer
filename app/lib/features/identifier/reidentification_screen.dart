import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show HapticFeedback;
import 'package:google_fonts/google_fonts.dart';

import '../../core/hardware/rfid_hardware_capture.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';

/// Doc 7 §3: OPER só troca com aprovação (`approvedBy`), que o app ainda não
/// colhe — fica com quem troca sem aprovação.
const reidentificationAccess = UiAccess(
  permissions: {'field.operate'},
  roles: {'PROD', 'TECN'},
  legacyRoles: {'PROD', 'TECN'},
);

enum _What {
  tag('Brinco', TaIcons.tag),
  chip('Chip', Icons.memory);

  const _What(this.label, this.icon);
  final String label;
  final IconData icon;
}

/// Figura tocada → motivo do Doc 5 §4.2.
enum _Reason {
  fell('Caiu', Icons.south, 'LOST'),
  broke('Quebrou', Icons.broken_image_outlined, 'DAMAGED'),
  unreadable('Não dá para ler', Icons.visibility_off_outlined, 'DAMAGED');

  const _Reason(this.label, this.icon, this.wire);
  final String label;
  final IconData icon;
  final String wire;
}

class ReidentificationScreen extends StatefulWidget {
  const ReidentificationScreen({super.key, this.animal});
  final Animal? animal;

  @override
  State<ReidentificationScreen> createState() => _ReidentificationScreenState();
}

class _ReidentificationScreenState extends State<ReidentificationScreen> {
  Animal? animal;
  _What? what;
  _Reason? reason;
  String typed = '';
  String chip = '';

  /// Vínculos do servidor; nulo enquanto não chegaram.
  List<AnimalIdentifier>? identifiers;
  bool failed = false;

  /// Havia registro na fila na hora de buscar: os vínculos podem estar velhos.
  bool held = false;
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    animal = widget.animal;
    _load();
  }

  Future<void> _load() async {
    final target = animal;
    if (target == null) return;
    setState(() {
      identifiers = null;
      failed = false;
      held = _waiting;
    });
    if (held) return;
    try {
      final values = await Services.of(
        context,
      ).api.identifiers(target.animalId);
      if (!mounted || animal?.animalId != target.animalId) return;
      setState(() {
        held = _waiting;
        identifiers = held ? null : values;
      });
    } catch (_) {
      if (!mounted || animal?.animalId != target.animalId) return;
      setState(() => failed = true);
    }
  }

  /// O vínculo ativo do mesmo tipo: trocar chip não pode desligar o brinco.
  AnimalIdentifier? get _old {
    final target = animal;
    final kind = what;
    if (target == null || kind == null) return null;
    String? value(AnimalIdentifier i) =>
        kind == _What.tag ? i.visualTagNumber : i.rfidCode;
    final current = kind == _What.tag
        ? target.visualTagNumber
        : target.rfidCode;
    final same = (identifiers ?? const <AnimalIdentifier>[]).where(
      // O segundo chip do brinco não é o que esta tela troca.
      (i) => i.active && value(i) != null && i.type != 'RFID_SECONDARY',
    );
    return same.where((i) => value(i) == current).firstOrNull ??
        same.firstOrNull;
  }

  /// Com troca ou cadastro na fila, o vínculo que o servidor conhece vai mudar.
  bool get _waiting => Services.of(context).outbox.entries.any(
    (e) =>
        e.isPending &&
        e.envelope.animalId == animal?.animalId &&
        (e.kind == EventKind.reidentification ||
            e.kind == EventKind.registerAnimal ||
            e.kind == EventKind.linkIdentifier),
  );

  String? get _whatBlocked {
    if (what == null) return 'Toque na figura.';
    if (held || _waiting) return 'Espere o registro anterior ser enviado.';
    if (failed) return 'Sem internet não dá para trocar.';
    if (identifiers == null) return 'Buscando...';
    if (_old == null) {
      return 'Este animal não tem ${what!.label.toLowerCase()} para trocar.';
    }
    return null;
  }

  Animal? get _chipOwner {
    final owner = Services.of(context).herd.byRfid(chip);
    return chip.isEmpty || owner?.animalId == animal?.animalId ? null : owner;
  }

  String? get _numberBlocked {
    final target = animal;
    if (target == null) return 'Escolha o animal.';
    if (what == _What.chip) {
      if (chip.isEmpty) return 'Passe o leitor no chip novo.';
      if (chip == _old?.rfidCode || target.hasChip(chip)) {
        return 'É o mesmo chip de antes.';
      }
      // R3: um chip ativo nunca pertence a dois animais.
      if (_chipOwner != null) return 'Use outro chip.';
      return null;
    }
    if (typed.isEmpty) return 'Digite o número novo.';
    if (typed == target.visualTagNumber) return 'É o mesmo número de antes.';
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    if (!reidentificationAccess.allows(services.auth)) {
      return const GuidedPage(
        title: 'Trocar brinco',
        question: 'Não dá para trocar',
        hint: 'Só o produtor ou o técnico troca brinco.',
        children: [],
      );
    }
    final target = animal;
    final isChip = what == _What.chip;
    final old = _old;
    final noun = isChip ? 'chip' : 'brinco';

    return GuidedSteps(
      title: 'Trocar brinco',
      finishLabel: 'Trocar $noun',
      finishIcon: what?.icon ?? TaIcons.tag,
      onFinish: _save,
      steps: [
        if (widget.animal == null)
          GuidedStep(
            question: 'Qual animal?',
            canAdvance: target != null,
            blockedReason: 'Escolha o animal.',
            builder: (_) => _animalStep(target),
          ),
        GuidedStep(
          question: 'O que trocar?',
          canAdvance: _whatBlocked == null,
          blockedReason: _whatBlocked,
          builder: (_) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              EqualHeightGrid(
                columnsFor: (_) => 2,
                children: [
                  for (final item in _What.values)
                    // Chip novo é do plano; trocar o brinco é sempre.
                    if (item != _What.chip || services.auth.offers('CHIP'))
                    GuidedPicture(
                      key: ValueKey('swap-what-${item.name}'),
                      icon: item.icon,
                      label: item.label,
                      selected: what == item,
                      onTap: () => setState(() {
                        what = item;
                        typed = '';
                        chip = '';
                      }),
                    ),
                ],
              ),
              if (failed || held) ...[
                const SizedBox(height: TaSpace.md),
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 88),
                  ),
                  onPressed: _load,
                  icon: const Icon(Icons.refresh),
                  label: const Text('Tentar de novo'),
                ),
              ],
            ],
          ),
        ),
        GuidedStep(
          question: 'Por quê?',
          canAdvance: reason != null,
          blockedReason: 'Toque na figura.',
          builder: (_) => EqualHeightGrid(
            columnsFor: (_) => 2,
            children: [
              for (final item in _Reason.values)
                GuidedPicture(
                  key: ValueKey('swap-reason-${item.name}'),
                  icon: item.icon,
                  label: item.label,
                  selected: reason == item,
                  onTap: () => setState(() => reason = item),
                ),
            ],
          ),
        ),
        GuidedStep(
          question: isChip ? 'Qual o chip novo?' : 'Qual o número novo?',
          canAdvance: _numberBlocked == null,
          blockedReason: _numberBlocked,
          builder: (_) => isChip ? _chipStep() : _tagStep(),
        ),
        GuidedStep(
          question: 'Está certo?',
          speech: target == null || reason == null
              ? null
              : isChip
              ? 'Trocar o chip do brinco ${_spell(target.visualTagNumber)}. '
                    'Chip novo termina em ${_spell(_end(chip))}. '
                    'Motivo: ${reason!.label}.'
              : 'Trocar o brinco ${_spell(target.visualTagNumber)} pelo '
                    'brinco ${_spell(typed)}. Motivo: ${reason!.label}.',
          builder: (context) => _check(context, target, old),
        ),
      ],
    );
  }

  Widget _animalStep(Animal? target) => target == null
      ? AnimalFinder(
          onFound: (found) {
            setState(() => animal = found);
            _load();
          },
        )
      : Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(child: _tag(target.visualTagNumber, EarTagSize.large)),
            const SizedBox(height: TaSpace.lg),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
              onPressed: () => setState(() {
                animal = null;
                what = null;
                identifiers = null;
                failed = false;
                held = false;
              }),
              icon: const Icon(Icons.swap_horiz),
              label: const Text('Trocar animal'),
            ),
          ],
        );

  bool get _repeated =>
      typed.isNotEmpty &&
      Services.of(
        context,
      ).herd.byTag(typed).any((a) => a.animalId != animal?.animalId);

  Widget _tagStep() {
    return GuidedSplit(
      lead: [
        NumberDisplay(value: typed),
        const SizedBox(height: TaSpace.sm),
      ],
      body: [
        NumberPad(
          value: typed,
          onChanged: (value) => setState(() => typed = value),
        ),
      ],
      tail: [
        // Número visual pode repetir (Doc 4): avisa, não impede. Embaixo, para
        // não tirar o teclado do lugar; a conferência repete.
        if (_repeated) ...[
          const SizedBox(height: TaSpace.sm),
          _Warning('Já tem outro animal com o número $typed.'),
        ],
      ],
    );
  }

  Widget _chipStep() {
    final owner = _chipOwner;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _ChipReader(code: chip, onRead: (code) => setState(() => chip = code)),
        if (owner != null) ...[
          const SizedBox(height: TaSpace.md),
          _Warning('Este chip já é do brinco ${owner.visualTagNumber}.'),
        ],
      ],
    );
  }

  Widget _check(BuildContext context, Animal? target, AnimalIdentifier? old) {
    final t = Theme.of(context).textTheme;
    final isChip = what == _What.chip;
    Widget side(String caption, String number, String? code) => Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(caption, style: t.titleMedium),
        const SizedBox(height: TaSpace.xs),
        _tag(number, EarTagSize.medium),
        if (code != null) Text(code, style: GoogleFonts.splineSansMono()),
      ],
    );
    final oldChip = old?.rfidCode ?? '';
    return Column(
      children: [
        if (isChip && target != null)
          Text('Brinco ${target.visualTagNumber}', style: t.headlineMedium),
        const SizedBox(height: TaSpace.md),
        Wrap(
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: TaSpace.md,
          runSpacing: TaSpace.md,
          children: [
            isChip
                ? side('Chip antigo', _end(oldChip), oldChip)
                : side('Antes', target?.visualTagNumber ?? '', null),
            Icon(Icons.arrow_forward, size: 48, color: TaColors.ink),
            isChip
                ? side('Chip novo', _end(chip), chip)
                : side('Agora', typed, null),
          ],
        ),
        const SizedBox(height: TaSpace.lg),
        if (reason != null) ...[
          Icon(reason!.icon, size: 56, color: TaColors.ink),
          Text(reason!.label, style: t.titleLarge),
        ],
        if (!isChip && _repeated) ...[
          const SizedBox(height: TaSpace.md),
          _Warning('Já tem outro animal com o número $typed.'),
        ],
      ],
    );
  }

  Widget _tag(String number, EarTagSize size) => MediaQuery.withNoTextScaling(
    child: EarTag(number: number, size: size),
  );

  void _save() {
    final services = Services.of(context);
    final target = animal;
    final old = _old;
    final why = reason;
    if (target == null ||
        old == null ||
        why == null ||
        _whatBlocked != null ||
        _numberBlocked != null) {
      return;
    }
    final isChip = what == _What.chip;
    // Um vínculo pode guardar chip e número juntos: o que não mudou segue.
    final rfid = isChip ? chip : old.rfidCode;
    final visual = isChip ? old.visualTagNumber : typed;
    services.outbox.enqueue(
      kind: EventKind.reidentification,
      subjectId: target.animalId,
      animalId: target.animalId,
      subjectLabel: 'Brinco ${target.visualTagNumber}',
      payload: {
        'oldIdentifierId': old.id,
        'newIdentifier': {
          'type': old.type,
          'rfidCode': ?rfid,
          'visualTagNumber': ?visual,
          'officialNumber': ?old.officialNumber,
        },
        'reason': why.wire,
      },
    );
    services.herd.applyLocalIdentifier(
      target.animalId,
      visualTagNumber: isChip ? null : typed,
      rfidCode: isChip ? chip : null,
    );
    final number = isChip ? target.visualTagNumber : typed;
    final picture = _tag(number, EarTagSize.large);
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (doneContext) => GuidedDoneScreen(
          title: 'Pronto!',
          message:
              '${isChip ? 'Chip' : 'Brinco'} trocado. '
              'Sobe sozinho quando tiver internet.',
          picture: picture,
          againLabel: 'Trocar outro',
          againIcon: TaIcons.tag,
          onAgain: () => Navigator.of(doneContext).pushReplacement(
            MaterialPageRoute<void>(
              builder: (_) => const ReidentificationScreen(),
            ),
          ),
        ),
      ),
    );
  }
}

String _spell(String number) => number.split('').join(' ');

String _end(String code) =>
    code.length <= 4 ? code : code.substring(code.length - 4);

/// Espera o leitor bipar o chip novo (mesma captura do `AnimalFinder`).
class _ChipReader extends StatefulWidget {
  const _ChipReader({required this.code, required this.onRead});

  final String code;
  final ValueChanged<String> onRead;

  @override
  State<_ChipReader> createState() => _ChipReaderState();
}

class _ChipReaderState extends State<_ChipReader>
    with RfidHardwareCapture<_ChipReader> {
  @override
  void initState() {
    super.initState();
    requestRfidFocus();
  }

  @override
  void dispose() {
    disposeRfidCapture();
    super.dispose();
  }

  @override
  bool get rfidCapturePaused => !(ModalRoute.of(context)?.isCurrent ?? true);

  @override
  void onRfidScan(String code) {
    // Número curto é de brinco, não de chip.
    if (code.length <= 6) {
      HapticFeedback.vibrate();
      return;
    }
    HapticFeedback.heavyImpact();
    widget.onRead(code);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final read = widget.code.isNotEmpty;
    return Focus(
      focusNode: rfidFocusNode,
      autofocus: true,
      onKeyEvent: onRfidKeyEvent,
      child: Column(
        children: [
          Icon(
            read ? Icons.check_circle : Icons.sensors,
            size: 120,
            color: read ? TaColors.sage : TaColors.pastureInk,
          ),
          const SizedBox(height: TaSpace.md),
          Text(
            read ? 'Chip lido' : 'Passe o leitor no chip novo',
            textAlign: TextAlign.center,
            style: t.titleLarge,
          ),
          if (read)
            Text(
              widget.code,
              textAlign: TextAlign.center,
              style: GoogleFonts.splineSansMono(fontSize: 18),
            ),
        ],
      ),
    );
  }
}

class _Warning extends StatelessWidget {
  const _Warning(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    return Semantics(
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
}
