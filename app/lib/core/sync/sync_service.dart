import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:uuid/uuid.dart';

import '../auth/auth_session.dart';

import '../../domain/models.dart';
import 'field_mail.dart';
import 'outbox.dart';

const _uuid = Uuid();

/// Tamanho máximo do lote de envio (Doc 8 §3).
const _batchSize = 500;

/// Backoff exponencial com teto (Doc 8 §4). Evento nunca expira.
const _backoff = [
  Duration(seconds: 5),
  Duration(seconds: 15),
  Duration(seconds: 45),
  Duration(minutes: 2),
  Duration(minutes: 5),
  Duration(minutes: 15),
];

enum ConnectivityState { offline, online, syncing }

/// Em que deu o envio pedido pela pessoa.
enum SendOutcome { sent, partly, refused, noConnection, suspended }

/// Cliente de sincronização: leva a fila local até `POST /v1/sync/batches` e
/// aplica os veredictos de volta na fila.
///
/// A decisão vinculante é sempre do servidor: o app antecipa validações para a
/// UX, mas quem aceita, rejeita ou marca conflito é a API.
class SyncService extends ChangeNotifier {
  SyncService({
    required this.outbox,
    required this.baseUrl,
    this.tokenProvider,
    this.onUnauthorized,
    this.session,
    this.mail,
    http.Client? client,
  }) : _client = client ?? http.Client();

  final Outbox outbox;
  final String baseUrl;
  final String? Function()? tokenProvider;
  final VoidCallback? onUnauthorized;

  /// Fazenda em uso, suspensão e papéis de quem está dentro.
  final AuthSession? session;
  final http.Client _client;

  /// Respostas e lugares dos avisos: vão depois dos registros.
  final FieldMail? mail;

  ConnectivityState _connectivity = ConnectivityState.offline;
  ConnectivityState get connectivity => _connectivity;

  DateTime? _lastSyncAt;
  DateTime? get lastSyncAt => _lastSyncAt;

  String? _lastError;
  String? get lastError => _lastError;

  int _failureStreak = 0;
  Timer? _retryTimer;
  Future<void>? _running;

  /// Desvio entre o relógio do aparelho e o do servidor (Doc 8 §9).
  int _clockSkewMs = 0;
  int get clockSkewMs => _clockSkewMs;

  void start() {
    _retryTimer?.cancel();
    unawaited(_bootstrap());
    _retryTimer = Timer.periodic(const Duration(seconds: 8), (_) {
      unawaited(_tick());
      // A âncora confirma segundos depois do aceite; sem esta repescagem o
      // evento ficaria eternamente exibido como "enviando" na tela.
      unawaited(refreshAnchors(_awaitingProof));
    });
  }

  /// Sem internet, primeiro pergunta se o servidor responde. Mandar a fila às
  /// cegas a cada volta fazia a tela alternar entre "enviando" e "esperando".
  Future<void> _tick() async {
    if (outbox.pending.isEmpty || _connectivity == ConnectivityState.offline) {
      await ping();
      if (_connectivity == ConnectivityState.offline) return;
    }
    await sync();
  }

  void stop() {
    _retryTimer?.cancel();
    _retryTimer = null;
    _connectivity = ConnectivityState.offline;
    notifyListeners();
  }

  /// Antes de enviar qualquer coisa, alinha a numeração com o servidor.
  /// Enviar primeiro e perguntar depois produziria uma leva inteira de
  /// ORDER_VIOLATION na primeira sincronização após reinstalar o app.
  Future<void> _bootstrap() async {
    await adoptServerSequence();
    await _tick();
  }

  Future<void> adoptServerSequence() async {
    try {
      final res = await _client
          .get(
            Uri.parse(
              '$baseUrl/v1/devices/${outbox.identity.deviceId}/sync-state',
            ),
            headers: _headers,
          )
          .timeout(const Duration(seconds: 8));
      if (_expireSessionFor(res)) return;
      if (res.statusCode != 200) return;
      final state = jsonDecode(res.body) as Map<String, Object?>;
      final last = state['lastSequence'];
      if (last is int) outbox.adoptServerSequence(last);
    } catch (_) {
      // Sem rede o app continua numerando a partir do que tem localmente;
      // o alinhamento acontece na primeira sincronização bem-sucedida.
    }
  }

  List<OutboxEntry> get _awaitingProof => outbox.entries
      .where(
        (e) =>
            e.state == SyncState.acceptedByApi ||
            e.state == SyncState.pendingBlockchain,
      )
      .toList();

  bool get _suspended => session?.suspended ?? false;

  /// Verificação barata de alcance do servidor. Sem isso o app só descobre que
  /// tem rede quando há algo para enviar, e mostra "offline" com a fila vazia.
  ///
  /// `/auth/me` atende todo papel, e é aqui que se sabe que o cliente foi
  /// suspenso ou liberado e que a fazenda em uso saiu do acesso.
  Future<void> ping() async {
    try {
      final res = await _client
          .get(Uri.parse('$baseUrl/v1/auth/me'), headers: _headers)
          .timeout(const Duration(seconds: 5));
      if (_expireSessionFor(res)) return;
      if (res.statusCode == 200) {
        _readClockSkew(res.headers);
        _connectivity = ConnectivityState.online;
        _lastError = null;
        session?.setSuspended(false);
        session?.followPrincipal(res);
      } else if (res.statusCode == 403 && session != null) {
        // Respondeu: não é falta de internet.
        _connectivity = ConnectivityState.online;
        _lastError = null;
        if (res.body.contains('ERR-ORG-SUSPENDED')) {
          session!.noticeRefusal(res);
        } else if (res.body.contains('ERR-AUTH-403')) {
          await session!.leaveFarm();
        }
      } else {
        _connectivity = ConnectivityState.offline;
      }
    } catch (_) {
      _connectivity = ConnectivityState.offline;
    }
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _retryTimer?.cancel();
    _client.close();
    super.dispose();
  }

  /// Envio pedido pela pessoa: acompanha até o fim, inclusive um envio
  /// automático que já estivesse em curso, e diz no que deu.
  Future<SendOutcome> sendNow() async {
    final wanted = outbox.pending.toList();
    await sync();
    // Pegou carona num envio que começou antes do último registro.
    if (_connectivity != ConnectivityState.offline &&
        wanted.any((e) => e.state == SyncState.pendingSync)) {
      await sync();
    }
    unawaited(sendPhotos(now: true));
    if (_suspended) return SendOutcome.suspended;
    if (wanted.any((e) => e.needsAttention)) return SendOutcome.refused;
    final left = wanted.where((e) => e.isPending).length;
    if (left == 0) return SendOutcome.sent;
    return left < wanted.length ? SendOutcome.partly : SendOutcome.noConnection;
  }

  /// Envia o que está pendente. Seguro chamar a qualquer momento: nunca há dois
  /// envios simultâneos (quem chama durante um espera por ele), e reenviar é
  /// inofensivo por idempotência (R23).
  Future<void> sync() =>
      _running ??= _sync().then((_) => _sendMail()).whenComplete(() {
        _running = null;
        unawaited(sendPhotos());
      });

  /// As fotos dos avisos vão por fora: uma demorada não segura uma pesagem.
  /// [now] é o toque em "Enviar": não espera o intervalo de depois da falha.
  Future<void> sendPhotos({bool now = false}) =>
      _sendMail(photos: true, force: now);

  Future<void> _sendMail({bool photos = false, bool force = false}) async {
    final box = mail;
    final actorId = outbox.identity.actorId;
    if (box == null || _suspended || box.waiting(actorId) == 0) return;
    await box.flush(
      client: _client,
      baseUrl: baseUrl,
      headers: _headers,
      actorId: actorId,
      photos: photos,
      force: force,
      // O aviso que o servidor ainda não aceitou não tem onde receber.
      waits: (noticeId) => outbox.entries.any(
        (e) => e.eventId == noticeId && (e.isPending || e.needsAttention),
      ),
    );
    if (!_disposed) notifyListeners();
  }

  bool _disposed = false;

  Future<void> _sync() async {
    if (_suspended) {
      // Suspenso: a fila fica quieta até o servidor liberar.
      await ping();
      if (_suspended) return;
    }
    final batch = outbox.pending.take(_batchSize).toList();
    if (batch.isEmpty) return;

    _connectivity = ConnectivityState.syncing;
    outbox.markSyncing(batch);
    notifyListeners();

    try {
      await _send(batch);

      _failureStreak = 0;
      _lastError = null;
      _lastSyncAt = DateTime.now();
      _connectivity = ConnectivityState.online;

      unawaited(refreshAnchors(batch));
    } catch (err) {
      // Falha de transporte devolve tudo para a fila: nada se perde, nada
      // duplica no reenvio (Doc 8 §4).
      outbox.requeue(batch);
      _failureStreak++;
      _lastError = _suspended ? null : err.toString();
      _connectivity = ConnectivityState.offline;
    } finally {
      notifyListeners();
    }
  }

  /// Recusas que valem para o conteúdo do lote, não para o aparelho ou a rede.
  static const _contentErrors = {400, 413, 422, 500};

  /// Envia [batch]. Um registro que o servidor não consegue processar não pode
  /// segurar os outros: o lote é partido ao meio, na ordem, até isolar quem
  /// trava. Ele continua esperando (nada se perde) e o resto sobe. O servidor só
  /// recusa sequência repetida, então mandar as posteriores antes é seguro.
  Future<void> _send(List<OutboxEntry> batch) async {
    final res = await _post(batch);
    if (res.statusCode == 200 || res.statusCode == 201) {
      _applyResults(res);
      return;
    }
    if (!_contentErrors.contains(res.statusCode) || !await _serverAnswers()) {
      throw http.ClientException('HTTP ${res.statusCode}: ${res.body}');
    }

    final held = <String>{};
    Future<void> isolate(List<OutboxEntry> part) async {
      final ready = [
        for (final e in part)
          if (!_dependsOn(e, held)) e,
      ];
      if (ready.isEmpty) return;
      final res = await _post(ready);
      if (res.statusCode == 200 || res.statusCode == 201) {
        _applyResults(res);
        return;
      }
      if (!_contentErrors.contains(res.statusCode)) {
        throw http.ClientException('HTTP ${res.statusCode}: ${res.body}');
      }
      if (ready.length == 1) {
        // Sem o cadastro, o peso e a mãe do mesmo animal seriam recusados para
        // sempre como "animal desconhecido": esperam junto.
        final e = ready.single;
        if (e.kind == EventKind.registerAnimal) {
          held.add(e.envelope.animalId ?? e.envelope.subjectId);
        }
        return;
      }
      await _halves(ready, isolate);
    }

    // O lote inteiro acabou de falhar: começa já pelas metades.
    if (batch.length > 1) await _halves(batch, isolate);
    // Quem não passou volta para a fila.
    outbox.requeue(batch);
  }

  static Future<void> _halves(
    List<OutboxEntry> part,
    Future<void> Function(List<OutboxEntry>) send,
  ) async {
    final half = part.length ~/ 2;
    await send(part.sublist(0, half));
    await send(part.sublist(half));
  }

  Future<bool> _serverAnswers() async {
    await ping();
    final answers = _connectivity == ConnectivityState.online;
    if (answers) _connectivity = ConnectivityState.syncing;
    return answers;
  }

  static bool _dependsOn(OutboxEntry e, Set<String> held) {
    if (held.isEmpty) return false;
    final json = jsonEncode(e.envelope.toJson());
    return held.any(json.contains);
  }

  Future<http.Response> _post(List<OutboxEntry> batch) async {
    final res = await _client
        .post(
          Uri.parse('$baseUrl/v1/sync/batches'),
          headers: {'content-type': 'application/json', ..._headers},
          body: jsonEncode({
            'batchId': _uuid.v7(),
            'deviceId': outbox.identity.deviceId,
            'clockSkewMs': _clockSkewMs,
            'events': batch.map((e) => e.envelope.toJson()).toList(),
          }),
        )
        .timeout(const Duration(seconds: 20));
    if (_expireSessionFor(res)) {
      throw http.ClientException('sessão expirada');
    }
    if (res.statusCode == 403) {
      session?.noticeRefusal(res);
      // Fazenda revogada: sem sair dela a fila ficaria presa aqui.
      if (res.body.contains('ERR-AUTH-403')) await ping();
    }
    return res;
  }

  void _applyResults(http.Response res) {
    _readClockSkew(res.headers);
    final decoded = jsonDecode(res.body) as Map<String, Object?>;
    final results = (decoded['results'] as List).cast<Map<String, Object?>>();
    for (final r in results) {
      outbox.applyVerdict(
        r['eventId'] as String,
        state: _stateFor(r['status'] as String),
        code: r['code'] as String?,
        detail: r['detail'] as String?,
      );
    }
  }

  /// Consulta a prova de ancoragem dos eventos aceitos. A âncora é assíncrona:
  /// o evento já vale mesmo antes de confirmar (Doc 8 §5).
  Future<void> refreshAnchors(List<OutboxEntry> batch) async {
    // A prova é de quem trabalha na fazenda; para o motorista a API recusa.
    if (batch.isEmpty || (session?.onlyDrives ?? false)) return;
    for (final entry in batch) {
      if (entry.state != SyncState.acceptedByApi &&
          entry.state != SyncState.pendingBlockchain) {
        continue;
      }
      try {
        final res = await _client
            .get(
              Uri.parse('$baseUrl/v1/anchors/${entry.eventId}/proof'),
              headers: _headers,
            )
            .timeout(const Duration(seconds: 10));
        if (_expireSessionFor(res)) return;
        if (res.statusCode != 200) continue;
        final anchor = jsonDecode(res.body) as Map<String, Object?>;
        if (anchor['status'] == 'CONFIRMED' && anchor['txId'] != null) {
          outbox.updateAnchor(entry.eventId, anchor['txId'] as String);
        }
      } catch (_) {
        // Prova é informação adicional; falhar aqui não afeta o evento.
      }
    }
    notifyListeners();
  }

  void _readClockSkew(Map<String, String> headers) {
    final dateHeader = headers['date'];
    if (dateHeader == null) return;
    final serverTime = DateTime.tryParse(dateHeader);
    if (serverTime == null) return;
    _clockSkewMs = DateTime.now().toUtc().difference(serverTime).inMilliseconds;
  }

  Map<String, String> get _headers {
    final account = session;
    if (account != null) return account.headers;
    final token = tokenProvider?.call();
    return token == null || token.isEmpty
        ? const {}
        : {'authorization': 'Bearer $token'};
  }

  bool _expireSessionFor(http.Response response) {
    if (response.statusCode != 401) return false;
    // Pedido feito com um token que já foi trocado (senha nova) falha e volta
    // para a fila, sem encerrar a sessão atual.
    final sent = response.request?.headers['authorization'];
    final current = _headers['authorization'];
    if (sent == null || current == null || sent == current) {
      onUnauthorized?.call();
    }
    return true;
  }

  Duration get nextRetryDelay =>
      _backoff[_failureStreak.clamp(0, _backoff.length - 1)];

  static SyncState _stateFor(String status) => switch (status) {
    'ACCEPTED' => SyncState.acceptedByApi,
    'CONFLICT' => SyncState.conflict,
    'REJECTED' => SyncState.rejectedByApi,
    _ => SyncState.pendingSync,
  };
}
