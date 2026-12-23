import 'dart:async';
import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../../domain/models.dart';
import 'event_envelope.dart';

/// Item da fila de saída: o evento e tudo o que o app sabe sobre o destino dele.
class OutboxEntry {
  OutboxEntry({
    required this.envelope,
    required this.kind,
    required this.subjectLabel,
    this.state = SyncState.pendingSync,
    this.errorCode,
    this.errorDetail,
    this.attempts = 0,
    this.blockchainTxId,
  });

  final EventEnvelope envelope;
  final EventKind kind;

  /// Como o operador reconhece o alvo: "Brinco 4127", "Lote Recria 12".
  final String subjectLabel;

  SyncState state;
  String? errorCode;
  String? errorDetail;
  int attempts;
  String? blockchainTxId;

  String get eventId => envelope.eventId;
  DateTime get recordedAt => envelope.recordedAt.toLocal();
  bool get isPending =>
      state == SyncState.pendingSync || state == SyncState.syncing;
  bool get needsAttention =>
      state == SyncState.conflict || state == SyncState.rejectedByApi;
}

/// Um fato ainda sem envelope: o que [Outbox.enqueueAll] precisa para gravar.
class EventDraft {
  const EventDraft({
    required this.kind,
    required this.subjectId,
    required this.subjectLabel,
    required this.payload,
    this.animalId,
    this.occurredAt,
    this.subjectType = 'ANIMAL',
  });

  final EventKind kind;
  final String subjectId;
  final String subjectLabel;
  final Map<String, Object?> payload;
  final String? animalId;
  final DateTime? occurredAt;
  final String subjectType;
}

/// Fila de eventos pendentes (Doc 8 §3).
///
/// A ordem de saída é a da sequência do dispositivo, que é monotônica e nunca
/// reutilizada — é ela, não o relógio, que define a ordem de processamento no
/// servidor (R27).
///
/// PERSISTÊNCIA: a fila é restaurada e gravada localmente via
/// SharedPreferences. O alvo de produção é Drift sobre SQLite com SQLCipher
/// (Doc 8 §2); a interface abaixo permanece estável para telas e sincronização.
class Outbox {
  Outbox({int initialSequence = 0, this.readOnly = false})
    : _sequence = initialSequence;

  /// Cópia usada com o aplicativo fechado: nunca grava a fila, só os
  /// veredictos, à parte ([saveVerdicts]).
  final bool readOnly;
  final _verdicts = <String>{};

  final List<OutboxEntry> _entries = [];
  int _sequence;
  EventIdentity _identity = DevIdentity.defaultIdentity;

  final _controller = StreamController<void>.broadcast();
  static const _storageKey = 'traceagro.outbox.v1';
  static const _verdictsKey = 'traceagro.outbox.verdicts';

  /// Restaura fila e contador antes do serviço de sync iniciar.
  Future<void> restore() async {
    SharedPreferences? prefs;
    try {
      prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_storageKey);
      if (raw == null || raw.isEmpty) return;
      final saved = jsonDecode(raw) as Map;
      _sequence = _max(_sequence, (saved['sequence'] as num?)?.toInt() ?? 0);
      final rawEntries = saved['entries'];
      if (rawEntries is! List) return;
      _entries
        ..clear()
        ..addAll(rawEntries.whereType<Map>().map(_entryFromJson));
      _controller.add(null);
    } catch (_) {
      // Captura nova continua possível se um dado local antigo corrompeu.
      if (!readOnly) await prefs?.remove(_storageKey);
    }
    if (!readOnly) await adoptVerdicts();
  }

  /// Deixa anotado o que o servidor respondeu com o aplicativo fechado. Se a
  /// anotação se perder, o reenvio devolve o mesmo veredicto (R23).
  Future<void> saveVerdicts() async {
    if (_verdicts.isEmpty) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    await prefs.setString(
      _verdictsKey,
      jsonEncode({
        ..._readVerdicts(prefs),
        for (final id in _verdicts)
          if (_byId(id) case final entry?)
            id: {
              'state': entry.state.name,
              'code': entry.errorCode,
              'detail': entry.errorDetail,
            },
      }),
    );
  }

  /// Junta o que subiu com o aplicativo fechado.
  Future<void> adoptVerdicts() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.reload();
      final saved = _readVerdicts(prefs);
      if (saved.isEmpty) return;
      for (final MapEntry(key: id, value: raw) in saved.entries) {
        // O que já foi respondido aqui vale mais que a anotação.
        if (!(_byId(id)?.isPending ?? false)) continue;
        final verdict = raw as Map;
        applyVerdict(
          id,
          state: _syncStateFromName(verdict['state'] as String?),
          code: verdict['code'] as String?,
          detail: verdict['detail'] as String?,
        );
      }
      // A fila precisa estar gravada antes de a anotação sumir.
      await flush();
      await prefs.remove(_verdictsKey);
    } catch (_) {
      // Sem a anotação, a fila sobe de novo e recebe a mesma resposta.
    }
  }

  static Map<String, Object?> _readVerdicts(SharedPreferences prefs) {
    final raw = prefs.getString(_verdictsKey);
    return raw == null ? {} : (jsonDecode(raw) as Map).cast<String, Object?>();
  }

  /// Emite a cada mudança para que as telas reajam sem polling.
  Stream<void> get changes => _controller.stream;

  List<OutboxEntry> get entries => List.unmodifiable(_entries);

  /// O que pode subir agora. A API assina o lote com quem está na sessão, então
  /// registro feito por outra pessoa espera ela entrar de novo: enviado agora,
  /// sairia com o nome errado.
  List<OutboxEntry> get pending =>
      _entries
          .where((e) => e.state == SyncState.pendingSync && _isMine(e))
          .toList()
        ..sort(
          (a, b) =>
              a.envelope.deviceSequence.compareTo(b.envelope.deviceSequence),
        );

  int get pendingCount => _entries.where((e) => e.isPending).length;

  /// Registros guardados por outra pessoa neste aparelho, ainda não enviados.
  int get heldForOthersCount =>
      _entries.where((e) => e.isPending && !_isMine(e)).length;

  bool _isMine(OutboxEntry e) => e.envelope.actorId == _identity.actorId;

  /// Precisam de alguém: conflito e recusa pedem a mesma atitude no campo.
  int get conflictCount => _entries.where((e) => e.needsAttention).length;

  /// Próximo número de sequência do dispositivo. Persistido junto com o evento
  /// na mesma transação para não haver lacuna nem repetição após reinício.
  int nextSequence() => ++_sequence;

  int get currentSequence => _sequence;
  EventIdentity get identity => _identity;

  /// A sessão nova vale para eventos futuros; o histórico local mantém a
  /// identidade original com que cada evento foi criado.
  void setIdentity(EventIdentity identity) {
    _identity = identity;
    _controller.add(null);
  }

  /// Retoma a contagem a partir da última sequência que o servidor aceitou
  /// deste aparelho. Sem isso, um app reinstalado (ou apenas reaberto, com a
  /// fila em memória) recomeçaria do zero e todo evento seria recusado com
  /// ORDER_VIOLATION por colidir com números já usados (Doc 8 §3).
  ///
  /// Só avança: um valor menor que o local seria retrocesso e reabriria a
  /// possibilidade de reutilizar número.
  void adoptServerSequence(int lastAcceptedSequence) {
    if (lastAcceptedSequence > _sequence) {
      _sequence = lastAcceptedSequence;
      unawaited(_persist());
      _controller.add(null);
    }
  }

  OutboxEntry enqueue({
    required EventKind kind,
    required String subjectId,
    required String subjectLabel,
    required Map<String, Object?> payload,
    String? animalId,
    DateTime? occurredAt,
    String subjectType = 'ANIMAL',
  }) => enqueueAll([
    EventDraft(
      kind: kind,
      subjectId: subjectId,
      subjectLabel: subjectLabel,
      payload: payload,
      animalId: animalId,
      occurredAt: occurredAt,
      subjectType: subjectType,
    ),
  ]).single;

  /// Grava vários fatos de uma vez: ou entram todos, ou nenhum. Os envelopes
  /// são montados antes de tocar na fila e na sequência, então uma falha no
  /// meio não deixa metade do manejo gravada (e repetir não duplica).
  List<OutboxEntry> enqueueAll(Iterable<EventDraft> drafts) {
    var sequence = _sequence;
    final built = [
      for (final draft in drafts)
        OutboxEntry(
          envelope: EventEnvelope.create(
            kind: draft.kind,
            subjectId: draft.subjectId,
            animalId: draft.animalId,
            deviceSequence: ++sequence,
            payload: draft.payload,
            occurredAt: draft.occurredAt,
            subjectType: draft.subjectType,
            identity: _identity,
          ),
          kind: draft.kind,
          subjectLabel: draft.subjectLabel,
        ),
    ];
    if (built.isEmpty) return built;
    _sequence = sequence;
    for (final entry in built) {
      _entries.insert(0, entry);
    }
    unawaited(_persist());
    _controller.add(null);
    return built;
  }

  void markSyncing(Iterable<OutboxEntry> batch) {
    for (final e in batch) {
      e.state = SyncState.syncing;
      e.attempts++;
    }
    unawaited(_persist());
    _controller.add(null);
  }

  void applyVerdict(
    String eventId, {
    required SyncState state,
    String? code,
    String? detail,
  }) {
    final entry = _byId(eventId);
    if (entry == null) return;
    if (readOnly && state != SyncState.pendingSync) _verdicts.add(eventId);
    entry.state = state;
    entry.errorCode = code;
    entry.errorDetail = detail;
    unawaited(_persist());
    _controller.add(null);
  }

  /// Falha de rede não é veredicto: o evento volta para a fila (Doc 8 §4).
  void requeue(Iterable<OutboxEntry> batch) {
    for (final e in batch) {
      if (e.state == SyncState.syncing) e.state = SyncState.pendingSync;
    }
    unawaited(_persist());
    _controller.add(null);
  }

  /// Devolve à fila um evento que o servidor recusou ou marcou como conflito.
  ///
  /// O reenvio é seguro por idempotência (R22/R23): se o servidor já tiver um
  /// veredicto para este eventId, devolve o mesmo veredicto em vez de duplicar.
  void retry(String eventId) {
    final entry = _byId(eventId);
    if (entry == null || !entry.needsAttention) return;
    entry.state = SyncState.pendingSync;
    entry.errorCode = null;
    entry.errorDetail = null;
    unawaited(_persist());
    _controller.add(null);
  }

  /// Tira da fila local um evento que já recebeu veredicto negativo definitivo
  /// do servidor.
  ///
  /// Não fere o append-only (R7/R8): o evento nunca entrou em `core.event` —
  /// foi recusado antes de virar fato — e o conflito continua registrado em
  /// `core.sync_conflict` para auditoria. O que sai daqui é só a cópia local
  /// de transmissão, que sem isso ficaria presa na tela para sempre.
  void discard(String eventId) {
    final entry = _byId(eventId);
    if (entry == null || !entry.needsAttention) return;
    _entries.remove(entry);
    unawaited(_persist());
    _controller.add(null);
  }

  void updateAnchor(String eventId, String txId) {
    final entry = _byId(eventId);
    if (entry == null) return;
    entry.blockchainTxId = txId;
    entry.state = SyncState.confirmedOnBlockchain;
    unawaited(_persist());
    _controller.add(null);
  }

  OutboxEntry? _byId(String eventId) {
    for (final e in _entries) {
      if (e.eventId == eventId) return e;
    }
    return null;
  }

  void dispose() => _controller.close();

  Future<void> _persist() async {
    if (readOnly) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        _storageKey,
        jsonEncode({
          'sequence': _sequence,
          'entries': _entries.map(_entryToJson).toList(),
        }),
      );
    } catch (_) {
      // WidgetsBinding ainda não inicializado em testes puros, ou storage
      // indisponível: a fila em memória continua válida nesta sessão.
    }
  }

  /// Sincroniza o snapshot em testes e no ciclo de fechamento do app.
  Future<void> flush() => _persist();
}

Map<String, Object?> _entryToJson(OutboxEntry entry) => {
  'envelope': entry.envelope.toJson(),
  'kind': entry.kind.wireName,
  'subjectLabel': entry.subjectLabel,
  'state': entry.state.name,
  'errorCode': entry.errorCode,
  'errorDetail': entry.errorDetail,
  'attempts': entry.attempts,
  'blockchainTxId': entry.blockchainTxId,
};

OutboxEntry _entryFromJson(Map raw) {
  final envelope = EventEnvelope.fromJson(
    (raw['envelope'] as Map).cast<String, Object?>(),
  );
  final savedState = _syncStateFromName(raw['state'] as String?);
  return OutboxEntry(
    envelope: envelope,
    kind: EventKind.fromWire(raw['kind'] as String) ?? EventKind.corrected,
    subjectLabel: raw['subjectLabel'] as String,
    // Encerrar o processo durante HTTP não pode deixar o evento preso em
    // SYNCING para sempre; na reabertura ele volta ao FIFO.
    state: savedState == SyncState.syncing ? SyncState.pendingSync : savedState,
    errorCode: raw['errorCode'] as String?,
    errorDetail: raw['errorDetail'] as String?,
    attempts: (raw['attempts'] as num?)?.toInt() ?? 0,
    blockchainTxId: raw['blockchainTxId'] as String?,
  );
}

SyncState _syncStateFromName(String? name) => SyncState.values.firstWhere(
  (state) => state.name == name,
  orElse: () => SyncState.pendingSync,
);

int _max(int a, int b) => a > b ? a : b;
