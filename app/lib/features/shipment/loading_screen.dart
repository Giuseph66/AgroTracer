import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/hardware/rfid_hardware_capture.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/ear_tag.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/number_pad.dart';
import '../../core/widgets/ta_icons.dart';
import '../../domain/models.dart';
import 'shipment_data.dart';

const _farmRoles = {'OPER', 'PROD', 'TECN'};

/// Quem confere a carga: a equipe da fazenda de origem, nunca o motorista.
const loadingAccess = UiAccess(
  permissions: {'field.operate'},
  roles: _farmRoles,
  legacyRoles: _farmRoles,
  area: 'SHIPMENTS',
  creates: 'SHIPMENTS',
);

/// Resposta a cada animal que se apresenta na porta do caminhão.
enum _Verdict { ok, warned, blocked, wrong, again }

enum _View { count, missing, finish }

class _Result {
  const _Result(this.verdict, this.name, {this.animalId, this.chip = false});

  final _Verdict verdict;

  /// Número do brinco, ou o fim do chip quando [chip].
  final String name;

  /// Sem brinco conhecido: chip não se apresenta como brinco (AGENTS §3.5).
  final bool chip;
  final String? animalId;
}

/// Quem já subiu em um embarque, guardado no aparelho: sair no meio não zera.
class _Progress {
  _Progress([Set<String>? loaded, this.done = false, this.checked])
    : loaded = loaded ?? {};

  final Set<String> loaded;
  bool done;

  /// Quem estava na lista quando a carga foi conferida. Mudou a lista de um
  /// embarque em preparo, a conferência não vale mais.
  Set<String>? checked;

  bool stillValid(Trip trip) {
    final now = trip.animals?.map((a) => a.animalId).toSet();
    final then = checked;
    return !trip.isDraft ||
        now == null ||
        then == null ||
        now.length == then.length && now.containsAll(then);
  }

  static String key(String shipmentId) => 'traceagro.loading.v1.$shipmentId';

  static _Progress read(SharedPreferences prefs, String shipmentId) {
    try {
      final saved = jsonDecode(prefs.getString(key(shipmentId))!) as Map;
      return _Progress(
        (saved['loaded'] as List).cast<String>().toSet(),
        saved['done'] == true,
        (saved['checked'] as List?)?.cast<String>().toSet(),
      );
    } catch (_) {
      return _Progress();
    }
  }

  Future<void> write(String shipmentId) async {
    final content = jsonEncode({
      'loaded': loaded.toList(),
      'done': done,
      'checked': checked?.toList(),
    });
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key(shipmentId), content);
  }
}

String _bare(String? code) => code?.replaceAll(' ', '') ?? '';

String _lastDigits(String code) =>
    code.length > 4 ? code.substring(code.length - 4) : code;

/// Como se chama o animal na porta do caminhão: o brinco, ou o fim do chip.
String _name(ShipmentAnimal a) {
  final chip = _bare(a.rfidCode);
  return a.visualTagNumber ?? (chip.isEmpty ? '?' : _lastDigits(chip));
}

String _spell(String text) => text.split('').join(' ');

/// Nota do aviso: os brincos que faltaram, sem cortar número no meio.
String? missingNote(List<String> names) {
  if (names.isEmpty) return null;
  var note = 'Faltou: ${names.first}';
  for (final (i, name) in names.indexed.skip(1)) {
    // 4 letras de folga para o ", …" do fim.
    if (note.length + name.length + 2 > (i == names.length - 1 ? 300 : 296)) {
      return '$note, …';
    }
    note = '$note, $name';
  }
  return note;
}

/// Carregar o caminhão: cada animal que sobe é lido ou digitado, e a tela
/// responde de longe. Funciona sem internet com o embarque guardado.
class LoadingScreen extends StatefulWidget {
  const LoadingScreen({super.key, this.client, this.shipmentId});

  final http.Client? client;

  /// Caminhão já tocado na lista de embarques.
  final String? shipmentId;

  @override
  State<LoadingScreen> createState() => _LoadingScreenState();
}

class _LoadingScreenState extends State<LoadingScreen>
    with RfidHardwareCapture<LoadingScreen> {
  TripReader? _reader;
  TripList? _list;
  bool _loading = true;
  final _progress = <String, _Progress>{};

  /// Conferidos antes e reabertos porque a lista mudou no site.
  final _changed = <String>{};

  /// Embarque que a pessoa escolheu ou em que já leu alguém.
  late String? _chosenId = widget.shipmentId;
  _View _view = _View.count;
  _Result? _result;
  String _typed = '';
  bool _saved = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_reader != null) return;
    final services = Services.of(context);
    if (!loadingAccess.allows(services.auth)) return;
    _reader = TripReader(services, client: widget.client);
    unawaited(_load());
  }

  @override
  void dispose() {
    _reader?.close();
    disposeRfidCapture();
    super.dispose();
  }

  /// Última leitura que gerou a resposta da tela.
  String _lastCode = '';

  Future<void> _load() async {
    final reader = _reader!;
    setState(() => _loading = true);
    final old = await reader.cached();
    // O que já subiu vem antes da lista: nenhuma leitura cai num embarque sem
    // a contagem dele.
    final prefs = await SharedPreferences.getInstance();
    void restore(TripList list) {
      for (final trip in list.trips) {
        final progress = _progress[trip.id] ??= _Progress.read(prefs, trip.id);
        if (progress.done && !progress.stillValid(trip)) {
          progress.done = false;
          _changed.add(trip.id);
        }
      }
    }

    if (!mounted) return;
    if (old.known) {
      restore(old);
      setState(() => _list = old);
    }
    final fresh = await reader.fetch();
    if (!mounted) return;
    restore(fresh);
    setState(() {
      _list = fresh;
      _loading = false;
    });
  }

  /// Sai desta fazenda. Em preparo vem antes: é o caminhão que está no curral;
  /// o que já saiu ainda pode ser conferido.
  List<Trip> get _candidates {
    final farm = Services.of(context).herd.propertyId;
    return [
      for (final status in const ['DRAFT', 'DISPATCHED'])
        for (final t in _list?.trips ?? const <Trip>[])
          if (t.status == status && t.originPropertyId == farm) t,
    ];
  }

  Trip? get _trip {
    final all = _candidates;
    if (_chosenId == null) return all.length == 1 ? all.single : null;
    return all.where((t) => t.id == _chosenId).firstOrNull;
  }

  int _loadedCount(Trip trip) {
    final loaded = _progress[trip.id]!.loaded;
    return trip.animals!.where((a) => loaded.contains(a.animalId)).length;
  }

  List<ShipmentAnimal> _missing(Trip trip) {
    final loaded = _progress[trip.id]!.loaded;
    return trip.animals!.where((a) => !loaded.contains(a.animalId)).toList();
  }

  bool _inWithdrawal(ShipmentAnimal a) =>
      Services.of(context).herd.byId(a.animalId)?.inWithdrawal ?? false;

  bool get _reading {
    final trip = _trip;
    return trip?.animals != null &&
        !_progress[trip!.id]!.done &&
        _view == _View.count;
  }

  @override
  bool get rfidCapturePaused =>
      !_reading || !(ModalRoute.of(context)?.isCurrent ?? true);

  @override
  void onRfidScan(String code) {
    if (_reading) _read(code);
  }

  _Result _verdictOn(
    _Verdict verdict,
    ShipmentAnimal a, {
    bool counted = false,
  }) => _Result(
    verdict,
    _name(a),
    chip: a.visualTagNumber == null,
    animalId: counted ? a.animalId : null,
  );

  /// [raw] é o chip lido ou o número do brinco (digitado ou de leitor curto).
  void _read(String raw) {
    final trip = _trip!;
    final code = _bare(raw);
    // O leitor repete o mesmo chip enquanto o boi está na frente dele: a
    // resposta que já está na tela continua valendo.
    if (code.isEmpty || (_result != null && code == _lastCode)) return;
    final herd = Services.of(context).herd;
    final known = herd.byRfid(code);
    final matches = trip.animals!
        .where(
          (a) =>
              _bare(a.rfidCode) == code ||
              _bare(a.secondaryRfidCode) == code ||
              a.animalId == known?.animalId ||
              (code.length <= 6 && a.visualTagNumber == code),
        )
        .toList();
    final progress = _progress[trip.id]!;
    final waiting = matches
        .where((a) => !progress.loaded.contains(a.animalId))
        .toList();

    // O outro chip do mesmo brinco também é repetição.
    if (waiting.isEmpty &&
        matches.isNotEmpty &&
        _result?.animalId == matches.first.animalId) {
      return;
    }
    _lastCode = code;

    final _Result result;
    if (matches.isEmpty) {
      // Número curto é brinco e aparece inteiro; chip que ninguém conhece
      // aparece como chip.
      final tag = code.length <= 6 ? code : known?.visualTagNumber;
      result = _Result(
        _Verdict.wrong,
        tag ?? _lastDigits(code),
        chip: tag == null,
      );
    } else if (waiting.isEmpty) {
      result = _verdictOn(_Verdict.again, matches.first);
    } else {
      // Número repetido no mesmo caminhão: primeiro o que pede cuidado.
      final animal = waiting.where(_inWithdrawal).firstOrNull ?? waiting.first;
      final held = _inWithdrawal(animal);
      if (held && trip.purpose == 'ABATE') {
        result = _verdictOn(_Verdict.blocked, animal);
      } else {
        progress.loaded.add(animal.animalId);
        unawaited(progress.write(trip.id));
        result = _verdictOn(
          held ? _Verdict.warned : _Verdict.ok,
          animal,
          counted: true,
        );
      }
    }
    if (result.verdict == _Verdict.ok) {
      HapticFeedback.heavyImpact();
    } else {
      HapticFeedback.vibrate();
    }
    setState(() {
      _chosenId = trip.id;
      _typed = '';
      _result = result;
    });
    final look = _look(result.verdict);
    Services.of(context).voice.announce(
      '${look.word}. ${result.chip ? 'Chip final' : 'Brinco'} '
      '${_spell(result.name)}. '
      '${look.detail == null ? '' : '${look.detail} '}'
      '${_loadedCount(trip)} de ${trip.animals!.length}.',
    );
  }

  void _undo(Trip trip, String animalId) {
    final progress = _progress[trip.id]!;
    progress.loaded.remove(animalId);
    unawaited(progress.write(trip.id));
    setState(() => _result = null);
  }

  /// Há um passo para desfazer antes de sair da tela.
  bool get _inside =>
      _result != null ||
      _view != _View.count ||
      (_chosenId != null && _candidates.length > 1);

  void _back() => setState(() {
    if (_result != null) {
      _result = null;
    } else if (_view != _View.count) {
      _view = _View.count;
    } else {
      _chosenId = null;
      _typed = '';
    }
  });

  @override
  Widget build(BuildContext context) {
    if (!loadingAccess.allows(Services.of(context).auth)) {
      return const GuidedPage(
        title: 'Carregar',
        question: 'Não dá para carregar',
        hint: 'Sua conta não tem liberação para isso.',
        children: [],
      );
    }
    final list = _list;
    if (list == null) return _state('Procurando o caminhão', TaIcons.truck);

    final candidates = _candidates;
    final trip = _trip;
    if (candidates.isEmpty) return _none(list);

    // Voltar do aparelho desfaz um passo antes de sair da tela.
    return PopScope(
      canPop: !_inside,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: trip == null
          ? _picker(candidates)
          : trip.animals == null
          ? _state(
              'A lista deste caminhão não chegou',
              Icons.cloud_off_outlined,
              hint: 'Ligue a internet uma vez para baixar.',
              retry: true,
            )
          : trip.animals!.isEmpty
          ? _state(
              'A lista deste caminhão está vazia',
              TaIcons.truck,
              hint: 'Quem vai no caminhão se escolhe no site.',
              retry: true,
            )
          : _progress[trip.id]!.done
          ? _alreadyDone(trip)
          : Focus(
              focusNode: rfidFocusNode,
              autofocus: true,
              onKeyEvent: onRfidKeyEvent,
              child: _result != null
                  ? _verdictScreen(trip, _result!)
                  : switch (_view) {
                      _View.count => _counting(trip),
                      _View.missing => _missingScreen(trip),
                      _View.finish => _finishScreen(trip),
                    },
            ),
    );
  }

  Widget _state(
    String question,
    IconData icon, {
    String? hint,
    bool retry = false,
  }) => GuidedPage(
    title: 'Carregar',
    question: question,
    hint: hint,
    children: [
      Icon(icon, size: 140, color: TaColors.inkSoft),
      if (retry) ...[
        const SizedBox(height: TaSpace.md),
        OutlinedButton.icon(
          key: const ValueKey('loading-retry'),
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
          onPressed: _loading ? null : _load,
          icon: const Icon(Icons.refresh),
          label: const Text('Tentar de novo'),
        ),
      ],
    ],
  );

  /// "Não tem caminhão" e "não sei" são coisas diferentes (AGENTS §2.5).
  Widget _none(TripList list) {
    // Lista velha do rebanho não diz de onde o caminhão sai.
    final unknown =
        !list.known ||
        list.trips.any(
          (t) =>
              (t.isDraft || t.status == 'DISPATCHED') &&
              t.originPropertyId == null,
        );
    if (_loading) return _state('Procurando o caminhão', TaIcons.truck);
    if (unknown) {
      return _state(
        'Ainda não sei',
        Icons.cloud_off_outlined,
        hint: 'A lista de embarques não chegou. Ligue a internet.',
        retry: true,
      );
    }
    return _state(
      'Nenhum caminhão para carregar',
      TaIcons.truck,
      hint: list.problem == null
          ? 'O embarque é feito no site.'
          : 'Sem internet: essa é a lista da última vez.',
      retry: true,
    );
  }

  static String _destination(Trip trip) => trip.destinationName == null
      ? 'Caminhão sem destino'
      : 'Para ${trip.destinationName}';

  static String _about(Trip trip) {
    final count = trip.animals?.length ?? trip.animalCount;
    return [
      trip.isDraft ? 'Em preparo' : 'Já saiu',
      count == 1 ? '1 animal' : '$count animais',
      if (trip.vehiclePlate case final plate?) 'Placa $plate',
    ].join(' · ');
  }

  Widget _picker(List<Trip> trips) => GuidedPage(
    title: 'Carregar',
    question: 'Qual caminhão?',
    children: [
      for (final trip in trips) ...[
        GuidedRow(
          key: ValueKey('loading-trip-${trip.id}'),
          icon: TaIcons.truck,
          label: _destination(trip),
          detail: _progress[trip.id]!.done
              ? 'Já conferido · ${_about(trip)}'
              : _about(trip),
          onTap: () => setState(() {
            _chosenId = trip.id;
            _view = _View.count;
            _result = null;
            _typed = '';
          }),
        ),
        const SizedBox(height: TaSpace.md),
      ],
    ],
  );

  Widget _alreadyDone(Trip trip) => GuidedPage(
    title: 'Carregar',
    question: 'Já foi conferido',
    hint:
        '${_loadedCount(trip)} de ${trip.animals!.length}. '
        '${_destination(trip)}.',
    children: [
      Icon(Icons.check_circle, size: 140, color: TaColors.sage),
      const SizedBox(height: TaSpace.md),
      OutlinedButton.icon(
        key: const ValueKey('loading-redo'),
        style: OutlinedButton.styleFrom(minimumSize: const Size(0, 88)),
        onPressed: () {
          final progress = _progress[trip.id]!
            ..done = false
            ..checked = null
            ..loaded.clear();
          unawaited(progress.write(trip.id));
          setState(() {
            _chosenId = trip.id;
            _view = _View.count;
            _saved = false;
          });
        },
        icon: const Icon(Icons.replay),
        label: const Text('Conferir de novo', textAlign: TextAlign.center),
      ),
    ],
  );

  /// O contador que se lê de longe.
  Widget _counter(Trip trip, {Color? color}) => FittedBox(
    fit: BoxFit.scaleDown,
    child: Text(
      '${_loadedCount(trip)} de ${trip.animals!.length}',
      key: const ValueKey('loading-counter'),
      style: Theme.of(
        context,
      ).textTheme.displayLarge!.copyWith(fontSize: 64, color: color),
    ),
  );

  Widget _page(
    String speech, {
    required List<Widget> children,
    required Widget footer,
  }) => Scaffold(
    appBar: guidedAppBar(
      context,
      title: 'Carregar',
      speech: speech,
      onBack: _inside ? _back : null,
    ),
    body: SafeArea(
      top: false,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(TaSpace.md),
              children: [
                GuidedWidth(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: children,
                  ),
                ),
              ],
            ),
          ),
          GuidedFooter(child: footer),
        ],
      ),
    ),
  );

  Widget _counting(Trip trip) {
    final t = Theme.of(context).textTheme;
    final speech =
        '${_destination(trip)}. ${_loadedCount(trip)} de '
        '${trip.animals!.length}. Passe o leitor ou digite o brinco.';
    return AutoSpeak(
      // Só ao abrir: depois de cada leitura quem fala é a resposta.
      text:
          '${_destination(trip)}. '
          '${_changed.contains(trip.id) ? 'A lista mudou no site. ' : ''}'
          'Passe o leitor ou digite o brinco.',
      child: _page(
        speech,
        children: [
          Text(
            _destination(trip),
            textAlign: TextAlign.center,
            style: t.titleLarge,
          ),
          _counter(trip),
          if (_changed.contains(trip.id))
            Text(
              'A lista mudou no site. Confira de novo.',
              textAlign: TextAlign.center,
              style: t.titleMedium!.copyWith(color: TaColors.clay),
            ),
          NumberDisplay(value: _typed),
          const SizedBox(height: TaSpace.sm),
          NumberPad(
            value: _typed,
            compact: true,
            onChanged: (value) => setState(() => _typed = value),
          ),
        ],
        footer: Row(
          children: [
            Expanded(
              child: GuidedFootButton(
                key: const ValueKey('loading-missing'),
                icon: Icons.help_outline,
                label: 'Quem falta',
                onPressed: () => setState(() => _view = _View.missing),
              ),
            ),
            const SizedBox(width: TaSpace.md),
            Expanded(
              child: _typed.isEmpty
                  ? GuidedFootButton(
                      key: const ValueKey('loading-finish'),
                      primary: true,
                      icon: Icons.flag,
                      label: 'Terminar',
                      onPressed: _loadedCount(trip) == 0
                          ? null
                          : () => setState(() => _view = _View.finish),
                    )
                  : GuidedFootButton(
                      key: const ValueKey('loading-check'),
                      primary: true,
                      icon: Icons.check,
                      label: 'Subiu',
                      onPressed: () => _read(_typed),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  ({String word, String? detail, IconData icon, Color color, Color back}) _look(
    _Verdict verdict,
  ) => switch (verdict) {
    _Verdict.ok => (
      word: 'Certo',
      detail: null,
      icon: Icons.check_circle,
      color: TaColors.sage,
      back: TaColors.sageBg,
    ),
    _Verdict.warned => (
      word: 'Em carência',
      detail: 'Pode subir: não vai para o abate.',
      icon: Icons.timer_outlined,
      color: TaColors.amber,
      back: TaColors.amberBg,
    ),
    _Verdict.blocked => (
      word: 'Em carência',
      detail: 'Não pode subir para o abate.',
      icon: Icons.timer_off_outlined,
      color: TaColors.clay,
      back: TaColors.clayBg,
    ),
    _Verdict.wrong => (
      word: 'Não é deste embarque',
      detail: 'Separe este animal.',
      icon: Icons.cancel,
      color: TaColors.clay,
      back: TaColors.clayBg,
    ),
    _Verdict.again => (
      word: 'Já subiu',
      detail: null,
      icon: Icons.replay_circle_filled,
      color: TaColors.sky,
      back: TaColors.skyBg,
    ),
  };

  /// Tela inteira na cor da resposta. O próximo chip pode ser lido sem tocar
  /// em nada.
  Widget _verdictScreen(Trip trip, _Result result) {
    final t = Theme.of(context).textTheme;
    final look = _look(result.verdict);
    final counted = result.animalId;
    return Scaffold(
      key: ValueKey('loading-verdict-${result.verdict.name}'),
      backgroundColor: look.back,
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(TaSpace.md),
                  child: Semantics(
                    liveRegion: true,
                    child: Column(
                      children: [
                        Icon(look.icon, size: 140, color: look.color),
                        Text(
                          look.word,
                          textAlign: TextAlign.center,
                          style: t.displayMedium!.copyWith(color: look.color),
                        ),
                        const SizedBox(height: TaSpace.md),
                        if (result.chip)
                          Text(
                            'Chip final ${result.name}',
                            textAlign: TextAlign.center,
                            style: t.headlineMedium,
                          )
                        else
                          MediaQuery.withNoTextScaling(
                            child: EarTag(
                              number: result.name,
                              size: EarTagSize.large,
                            ),
                          ),
                        if (look.detail != null) ...[
                          const SizedBox(height: TaSpace.md),
                          Text(
                            look.detail!,
                            textAlign: TextAlign.center,
                            style: t.titleLarge,
                          ),
                        ],
                        const SizedBox(height: TaSpace.md),
                        _counter(trip),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            GuidedFooter(
              child: Row(
                children: [
                  if (counted != null) ...[
                    Expanded(
                      child: GuidedFootButton(
                        key: const ValueKey('loading-undo'),
                        icon: Icons.undo,
                        label: 'Não subiu',
                        onPressed: () => _undo(trip, counted),
                      ),
                    ),
                    const SizedBox(width: TaSpace.md),
                  ],
                  Expanded(
                    flex: 2,
                    child: FilledButton.icon(
                      key: const ValueKey('loading-next'),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(0, 88),
                      ),
                      onPressed: _back,
                      icon: const Icon(Icons.arrow_forward),
                      label: const Text('Próximo'),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _tags(List<ShipmentAnimal> animals, Trip trip) => Wrap(
    alignment: WrapAlignment.center,
    spacing: TaSpace.md,
    runSpacing: TaSpace.md,
    children: [
      for (final a in animals)
        Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // O brinco é desenho: o número não cresce com a letra.
            MediaQuery.withNoTextScaling(
              child: EarTag(number: _name(a), size: EarTagSize.small),
            ),
            if (_inWithdrawal(a))
              Icon(
                Icons.timer_outlined,
                semanticLabel: 'em carência',
                color: trip.purpose == 'ABATE' ? TaColors.clay : TaColors.amber,
              ),
          ],
        ),
    ],
  );

  Widget _missingScreen(Trip trip) {
    final missing = _missing(trip);
    final speech = missing.isEmpty
        ? 'Todos subiram.'
        : 'Faltam ${missing.length}: '
              '${missing.take(10).map((a) => _spell(_name(a))).join(', ')}.';
    return AutoSpeak(
      text: speech,
      child: _page(
        speech,
        children: [
          Text(
            missing.isEmpty ? 'Todos subiram' : 'Faltam ${missing.length}',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.displayMedium,
          ),
          const SizedBox(height: TaSpace.md),
          _tags(missing, trip),
        ],
        footer: GuidedFootButton(
          key: const ValueKey('loading-back'),
          icon: Icons.arrow_back,
          label: 'Voltar',
          onPressed: _back,
        ),
      ),
    );
  }

  Widget _finishScreen(Trip trip) {
    final missing = _missing(trip);
    final speech = [
      '${_loadedCount(trip)} de ${trip.animals!.length} no caminhão',
      if (missing.isNotEmpty) 'Faltam ${missing.length}',
      'Terminar?',
    ].join('. ');
    return AutoSpeak(
      text: speech,
      child: _page(
        speech,
        children: [
          Text(
            'Terminar?',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.displayMedium,
          ),
          Icon(TaIcons.truck, size: 96, color: TaColors.ink),
          _counter(trip),
          if (missing.isNotEmpty) ...[
            const SizedBox(height: TaSpace.md),
            Text(
              'Faltam ${missing.length}',
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.titleLarge!.copyWith(color: TaColors.clay),
            ),
            const SizedBox(height: TaSpace.sm),
            _tags(missing, trip),
          ],
        ],
        footer: Row(
          children: [
            Expanded(
              child: GuidedFootButton(
                key: const ValueKey('loading-back'),
                icon: Icons.arrow_back,
                label: 'Voltar',
                onPressed: _back,
              ),
            ),
            const SizedBox(width: TaSpace.md),
            Expanded(
              flex: 2,
              child: FilledButton.icon(
                key: const ValueKey('loading-send'),
                style: FilledButton.styleFrom(minimumSize: const Size(0, 88)),
                onPressed: () => _save(trip),
                icon: const Icon(Icons.check),
                label: const Text(
                  'Terminar e avisar',
                  textAlign: TextAlign.center,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _save(Trip trip) {
    if (_saved) return;
    _saved = true;
    final services = Services.of(context);
    final loaded = _loadedCount(trip);
    final expected = trip.animals!.length;
    final missing = _missing(trip);
    final aboard = _progress[trip.id]!.loaded;
    final farm = services.outbox.identity.propertyName;
    services.outbox.enqueue(
      kind: EventKind.shipmentCheckpoint,
      subjectId: trip.id,
      subjectType: 'SHIPMENT',
      subjectLabel: trip.destinationName == null
          ? 'Carga'
          : 'Carga para ${trip.destinationName}',
      payload: {
        'shipmentId': trip.id,
        'kind': 'LOADED',
        'place': farm.isEmpty ? 'Na fazenda' : farm,
        'note': ?missingNote([
          for (final a in missing) a.visualTagNumber ?? 'chip ${_name(a)}',
        ]),
        'loadedCount': loaded,
        'expectedCount': expected,
        'animalIds': [
          for (final a in trip.animals!)
            if (aboard.contains(a.animalId)) a.animalId,
        ],
      },
    );
    final progress = _progress[trip.id]!
      ..done = true
      ..checked = trip.animals!.map((a) => a.animalId).toSet();
    unawaited(progress.write(trip.id));
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (done) => GuidedDoneScreen(
          title: missing.isEmpty ? 'Todos subiram' : 'Conferido',
          message:
              '$loaded de $expected no caminhão. '
              '${trip.isDraft ? 'A saída se registra no site. ' : ''}'
              'Sobe sozinho quando tiver internet.',
          picture: Icon(TaIcons.truck, size: 96, color: TaColors.ink),
          againLabel: 'Outro caminhão',
          againIcon: TaIcons.truck,
          onAgain: () => Navigator.of(done).pushReplacement(
            MaterialPageRoute<void>(
              builder: (_) => LoadingScreen(client: widget.client),
            ),
          ),
        ),
      ),
    );
  }
}
