import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/field/device_links.dart';
import '../../core/services.dart';
import '../../core/sync/field_mail.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/animal_finder.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/equal_height_grid.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import '../death/death_screen.dart';
import 'notice_kinds.dart';

const _noticeRoles = {'OPER', 'PROD', 'TECN', 'VETE'};

/// Quem pode avisar o patrão.
const noticeAccess = UiAccess(
  permissions: {'field.operate', 'health.apply', 'health.private'},
  roles: _noticeRoles,
  legacyRoles: _noticeRoles,
);

/// "Avisar o patrão": o que viu, de qual animal ou pasto, confere e manda.
///
/// É aviso: não muda situação, carência nem peso de ninguém. Funciona sem
/// internet, pela mesma fila dos outros registros.
class NoticeScreen extends StatefulWidget {
  const NoticeScreen({super.key});

  @override
  State<NoticeScreen> createState() => _NoticeScreenState();
}

class _NoticeScreenState extends State<NoticeScreen> {
  static const _maxNote = 300;

  NoticeKind? _kind;
  Animal? _animal;
  bool _unknownAnimal = false;
  String? _paddockId;
  bool _unknownPaddock = false;
  bool _writing = false;
  bool _saved = false;

  /// Só existe se a pessoa tocar: o lugar nunca vai sozinho.
  Here? _here;
  bool _locating = false;
  final _note = TextEditingController();

  /// A foto tirada e ainda não entregue à fila: desistiu, o arquivo sai.
  String? _photo;
  Uint8List? _picture;
  bool _shooting = false;
  String? _photoProblem;

  @override
  void dispose() {
    _dropPhoto();
    _note.dispose();
    super.dispose();
  }

  static String _spell(String number) => number.split('').join(' ');

  // O número do brinco é desenho: com letra ampliada ele quebraria a placa.
  static Widget _tag(Animal animal) => MediaQuery.withNoTextScaling(
    child: EarTag(number: animal.visualTagNumber, size: EarTagSize.large),
  );

  Paddock? _paddock(AppServices services) =>
      services.herd.paddocks.where((p) => p.id == _paddockId).firstOrNull;

  /// O aviso dito em uma linha: de quem ou de onde.
  String _where(AppServices services) => switch (_kind?.about) {
    NoticeAbout.animal =>
      _animal == null
          ? 'Não sei qual animal'
          : 'Brinco ${_animal!.visualTagNumber}',
    NoticeAbout.paddock => _paddock(services)?.name ?? 'Não sei qual pasto',
    _ => '',
  };

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    if (!noticeAccess.allows(services.auth)) {
      return const GuidedPage(
        title: 'Avisar',
        question: 'Não dá para avisar',
        hint: 'Sua conta não tem liberação para isso.',
        children: [],
      );
    }
    final kind = _kind;
    return ListenableBuilder(
      listenable: services.herd,
      builder: (context, _) => GuidedSteps(
        title: 'Avisar o patrão',
        finishLabel: 'Mandar aviso',
        finishIcon: Icons.campaign,
        onFinish: _save,
        steps: [
          _whatStep(),
          if (kind?.about == NoticeAbout.animal) _animalStep(),
          if (kind?.about == NoticeAbout.paddock) _paddockStep(services),
          if (canTakePhoto) _photoStep(),
          _confirmStep(services),
        ],
      ),
    );
  }

  GuidedStep _whatStep() => GuidedStep(
    question: 'O que você viu?',
    speech:
        'O que você viu? '
        '${NoticeKind.values.map((k) => k.label).join('. ')}.',
    canAdvance: _kind != null,
    blockedReason: 'Toque numa figura.',
    builder: (context) => EqualHeightGrid(
      // Letra do sistema grande: menos colunas, para a palavra não quebrar.
      columnsFor: (width) =>
          (width / MediaQuery.textScalerOf(context).scale(150)).floor().clamp(
            1,
            isWideScreen(context) ? 4 : 2,
          ),
      children: [
        for (final kind in NoticeKind.values)
          GuidedPicture(
            key: ValueKey('notice-kind-${kind.wire}'),
            icon: kind.icon,
            label: kind.label,
            selected: _kind == kind,
            onTap: () => setState(() => _kind = kind),
          ),
      ],
    ),
  );

  GuidedStep _animalStep() {
    final chosen = _animal;
    return GuidedStep(
      question: 'Qual animal?',
      canAdvance: chosen != null || _unknownAnimal,
      blockedReason: 'Escolha ou toque em Não sei.',
      builder: (_) => chosen == null
          ? AnimalFinder(
              skipKey: const ValueKey('notice-unknown-animal'),
              skipLabel: 'Não sei qual',
              skipped: _unknownAnimal,
              onSkip: () => setState(() => _unknownAnimal = true),
              onFound: (found) => setState(() {
                _animal = found;
                _unknownAnimal = false;
              }),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Center(child: _tag(chosen)),
                const SizedBox(height: TaSpace.lg),
                OutlinedButton.icon(
                  key: const ValueKey('notice-change-animal'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 88),
                  ),
                  onPressed: () => setState(() => _animal = null),
                  icon: const Icon(Icons.swap_horiz),
                  label: const Text('Trocar animal'),
                ),
              ],
            ),
    );
  }

  GuidedStep _paddockStep(AppServices services) {
    final paddocks = services.herd.paddocks;
    return GuidedStep(
      question: 'Em qual pasto?',
      hint: paddocks.isEmpty
          ? 'A lista de pastos não chegou neste aparelho.'
          : null,
      canAdvance: _paddock(services) != null || _unknownPaddock,
      blockedReason: 'Toque no pasto ou em Não sei.',
      builder: (_) => GuidedList(
        children: [
          // Primeiro: no fim de uma lista comprida ninguém o acha.
          GuidedChoice(
            key: const ValueKey('notice-unknown-paddock'),
            label: 'Não sei',
            leading: Icon(Icons.question_mark, size: 40, color: TaColors.ink),
            selected: _unknownPaddock,
            onTap: () => setState(() {
              _unknownPaddock = true;
              _paddockId = null;
            }),
          ),
          for (final paddock in paddocks)
            GuidedChoice(
              key: ValueKey('notice-paddock-${paddock.id}'),
              label: paddock.name,
              leading: Icon(TaIcons.fence, size: 40, color: TaColors.ink),
              selected: _paddockId == paddock.id,
              onTap: () => setState(() {
                _paddockId = paddock.id;
                _unknownPaddock = false;
              }),
            ),
        ],
      ),
    );
  }

  void _dropPhoto() {
    if (_photo case final path?) FieldMail.deletePhoto(path);
    _photo = null;
    _picture = null;
  }

  Future<void> _shoot() async {
    if (_shooting) return;
    setState(() {
      _shooting = true;
      _photoProblem = null;
    });
    final shot = await Services.of(context).takePhoto();
    final path = shot.path;
    if (!mounted) {
      if (path != null) FieldMail.deletePhoto(path);
      return;
    }
    setState(() {
      _shooting = false;
      _photoProblem = shot.problem;
      if (path == null) return;
      try {
        final bytes = File(path).readAsBytesSync();
        _dropPhoto();
        _photo = path;
        _picture = bytes;
      } on FileSystemException {
        _photoProblem = 'A foto não deu certo. Tente de novo.';
      }
    });
  }

  Widget _preview(Uint8List picture, double height) => ClipRRect(
    borderRadius: const BorderRadius.all(TaRadius.rMd),
    child: Image.memory(
      picture,
      key: const ValueKey('notice-photo-preview'),
      height: height,
      fit: BoxFit.contain,
      semanticLabel: 'Foto que vai no aviso',
      errorBuilder: (_, _, _) => const Icon(Icons.photo, size: 96),
    ),
  );

  /// Ninguém é obrigado: dá para seguir sem tocar em nada.
  GuidedStep _photoStep() {
    final picture = _picture;
    return GuidedStep(
      question: 'Quer tirar uma foto?',
      hint: 'Se não quiser, é só seguir.',
      canAdvance: !_shooting,
      builder: (context) {
        final t = Theme.of(context).textTheme;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (picture != null) ...[
              _preview(picture, 220),
              const SizedBox(height: TaSpace.md),
            ],
            FilledButton.icon(
              key: const ValueKey('notice-photo'),
              style: FilledButton.styleFrom(minimumSize: const Size(0, 96)),
              onPressed: _shooting ? null : _shoot,
              icon: const Icon(Icons.photo_camera, size: 36),
              label: Text(
                picture == null ? 'Tirar foto' : 'Tirar outra foto',
                textAlign: TextAlign.center,
              ),
            ),
            if (picture != null) ...[
              const SizedBox(height: TaSpace.md),
              OutlinedButton.icon(
                key: const ValueKey('notice-photo-remove'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 72)),
                onPressed: () => setState(_dropPhoto),
                icon: const Icon(Icons.delete_outline),
                label: const Text('Tirar a foto do aviso'),
              ),
            ],
            if (_photoProblem case final problem?)
              Text(problem, textAlign: TextAlign.center, style: t.titleMedium),
          ],
        );
      },
    );
  }

  Future<void> _locate() async {
    setState(() => _locating = true);
    final here = await Services.of(context).locate();
    if (mounted) {
      setState(() {
        _here = here;
        _locating = false;
      });
    }
  }

  /// Tocar para mandar o lugar, ou para tirar o que já foi pego.
  Widget _placeButton(TextTheme t) {
    final here = _here;
    final got = here?.lat != null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        OutlinedButton.icon(
          key: const ValueKey('notice-place'),
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 72)),
          onPressed: _locating
              ? null
              : got
              ? () => setState(() => _here = null)
              : _locate,
          icon: Icon(got ? Icons.location_off_outlined : Icons.place),
          label: Text(
            _locating
                ? 'Procurando o lugar'
                : got
                ? 'Tirar o lugar'
                : 'Mandar o lugar onde estou',
            textAlign: TextAlign.center,
          ),
        ),
        if (got)
          Text(
            'O lugar vai junto do aviso.',
            textAlign: TextAlign.center,
            style: t.titleMedium,
          )
        else if (here?.problem != null)
          Text(
            '${here!.problem} O aviso vai sem ele.',
            textAlign: TextAlign.center,
            style: t.titleMedium,
          ),
      ],
    );
  }

  GuidedStep _confirmStep(AppServices services) {
    final kind = _kind;
    final where = _where(services);
    final aboutAnimal = kind?.about == NoticeAbout.animal;
    final warning = aboutAnimal
        ? 'É só um aviso. Não dá baixa no animal.'
        : 'É só um aviso para quem cuida da fazenda.';
    final spoken = aboutAnimal && _animal != null
        ? 'Brinco ${_spell(_animal!.visualTagNumber)}'
        : where;
    return GuidedStep(
      question: 'Está certo?',
      speech: [
        'Aviso: ${kind?.label ?? ''}',
        if (spoken.isNotEmpty) spoken,
        if (_photo != null) 'Com foto',
        warning,
      ].join('. ').replaceAll('..', '.'),
      builder: (context) {
        final t = Theme.of(context).textTheme;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Icon(kind?.icon, size: 96, color: TaColors.ink),
            Text(
              kind?.label ?? '',
              textAlign: TextAlign.center,
              style: t.displayMedium,
            ),
            const SizedBox(height: TaSpace.sm),
            if (aboutAnimal && _animal != null)
              Center(child: _tag(_animal!))
            else if (where.isNotEmpty)
              Text(where, textAlign: TextAlign.center, style: t.headlineMedium),
            if (_picture case final picture?) ...[
              const SizedBox(height: TaSpace.sm),
              _preview(picture, 160),
              Text(
                'A foto vai junto do aviso.',
                textAlign: TextAlign.center,
                style: t.titleMedium,
              ),
            ],
            const SizedBox(height: TaSpace.md),
            Container(
              padding: const EdgeInsets.all(TaSpace.md),
              decoration: BoxDecoration(
                color: TaColors.skyBg,
                borderRadius: const BorderRadius.all(TaRadius.rMd),
                border: Border.all(color: TaColors.sky, width: 2),
              ),
              child: Text(
                warning,
                textAlign: TextAlign.center,
                style: t.titleLarge,
              ),
            ),
            const SizedBox(height: TaSpace.md),
            _placeButton(t),
            const SizedBox(height: TaSpace.md),
            // Escrever é escolha de quem quer; ninguém precisa.
            if (_writing)
              TextField(
                key: const ValueKey('notice-note'),
                controller: _note,
                autofocus: true,
                minLines: 2,
                maxLines: 4,
                inputFormatters: [LengthLimitingTextInputFormatter(_maxNote)],
                style: t.titleMedium,
                decoration: InputDecoration(
                  labelText: 'Recado',
                  filled: true,
                  fillColor: TaColors.paper,
                  border: const OutlineInputBorder(),
                ),
              )
            else
              OutlinedButton.icon(
                key: const ValueKey('notice-write'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 72)),
                onPressed: () => setState(() => _writing = true),
                icon: const Icon(Icons.edit_outlined),
                label: const Text(
                  'Escrever um recado',
                  textAlign: TextAlign.center,
                ),
              ),
          ],
        );
      },
    );
  }

  void _save() {
    final kind = _kind;
    if (_saved || kind == null) return;
    _saved = true;
    final services = Services.of(context);
    // Só o que vale para este tipo: quem voltou e trocou a figura não leva o
    // animal ou o pasto da escolha anterior.
    final animal = kind.about == NoticeAbout.animal ? _animal : null;
    final paddock = kind.about == NoticeAbout.paddock
        ? _paddock(services)
        : null;
    final note = _note.text.trim();
    final entry = services.outbox.enqueue(
      kind: EventKind.fieldNotice,
      subjectId: animal?.animalId ?? services.outbox.identity.propertyId,
      subjectType: animal == null ? 'PROPERTY' : 'ANIMAL',
      animalId: animal?.animalId,
      subjectLabel: animal != null
          ? 'Brinco ${animal.visualTagNumber}'
          : paddock?.name ?? kind.label,
      payload: {
        'kind': kind.wire,
        'paddockId': ?paddock?.id,
        if (note.isNotEmpty) 'note': note,
      },
    );

    // O lugar é dado sensível: vai fora do evento, depois que o aviso subir.
    final here = _here;
    if (here?.lat != null) {
      unawaited(
        services.mail.add(
          actorId: services.outbox.identity.actorId,
          noticeId: entry.eventId,
          path: 'place',
          body: {
            'lat': here!.lat,
            'lon': here.lon,
            'accuracyM': ?here.accuracyM,
          },
        ),
      );
    }

    // Como o lugar, a foto vai fora do evento e só depois do aviso. Daqui em
    // diante o arquivo é da fila.
    if (_photo case final path?) {
      unawaited(
        services.mail
            .add(
              actorId: services.outbox.identity.actorId,
              noticeId: entry.eventId,
              path: 'photo',
              body: {'file': path},
            )
            .then((_) => services.sync.sync()),
      );
      _photo = null;
    }

    final dead =
        kind == NoticeKind.foundDead && deathAccess.allows(services.auth);
    final message = [
      '${kind.label}.',
      if (kind.about == NoticeAbout.animal) 'É só aviso: não dá baixa.',
      'Sobe sozinho quando tiver internet.',
    ].join(' ');
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (done) => GuidedDoneScreen(
          title: 'Aviso anotado',
          message: message,
          picture: animal != null
              ? _tag(animal)
              : Icon(kind.icon, size: 96, color: TaColors.ink),
          againLabel: dead ? 'Registrar morte' : 'Outro aviso',
          againIcon: dead ? TaIcons.skull : Icons.campaign,
          onAgain: () => Navigator.of(done).pushReplacement(
            MaterialPageRoute<void>(
              builder: (_) =>
                  dead ? DeathScreen(animal: animal) : const NoticeScreen(),
            ),
          ),
        ),
      ),
    );
  }
}
