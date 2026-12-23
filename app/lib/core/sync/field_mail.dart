import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';

/// Recado que não é fato do rebanho: a resposta da conversa e o lugar de um
/// aviso, e a marca de tarefa feita. Não entra na fila de eventos nem gasta a
/// sequência do aparelho.
class MailItem {
  MailItem({
    required this.id,
    required this.actorId,
    required this.noticeId,
    required this.path,
    required this.body,
    required this.createdAt,
    this.refused,
    this.resource = 'notices',
    this.label,
  });

  factory MailItem.fromJson(Map<String, Object?> j) => MailItem(
    id: j['id'] as String,
    actorId: j['actorId'] as String,
    noticeId: j['noticeId'] as String,
    path: j['path'] as String,
    body: (j['body'] as Map).cast<String, Object?>(),
    createdAt: DateTime.parse(j['createdAt'] as String).toLocal(),
    refused: j['refused'] as int?,
    // O que já estava guardado antes das tarefas não traz: era de aviso.
    resource: j['resource'] as String? ?? 'notices',
    label: j['label'] as String?,
  );

  final String id;
  final String actorId;

  /// Id do aviso ou da tarefa de que o recado fala.
  final String noticeId;

  /// `notices` ou `tasks`, o começo do endereço.
  final String resource;

  /// `replies`, `place` ou `done`, o fim do endereço.
  final String path;

  /// Como a pessoa conhece a coisa, para dizer qual foi recusada. Não vai ao
  /// servidor.
  final String? label;
  final Map<String, Object?> body;
  final DateTime createdAt;

  /// Código com que o servidor recusou de vez; nulo = ainda vai.
  int? refused;

  bool get isReply => resource == 'notices' && path == 'replies';
  bool get isTaskDone => resource == 'tasks';

  Map<String, Object?> toJson() => {
    'id': id,
    'actorId': actorId,
    'noticeId': noticeId,
    'path': path,
    'body': body,
    'createdAt': createdAt.toUtc().toIso8601String(),
    'refused': ?refused,
    'resource': resource,
    'label': ?label,
  };
}

/// Fila dos recados: guardada no aparelho, enviada quando há internet. Cada
/// item leva o próprio id, então reenviar não duplica.
class FieldMail extends ChangeNotifier {
  /// [readOnly] é o envio com o aplicativo fechado: não regrava a fila.
  FieldMail({this.readOnly = false});

  static const _key = 'traceagro.field-mail.v1';
  final bool readOnly;
  final List<MailItem> _items = [];
  Future<void>? _sending;

  Future<void> restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_key);
      if (raw == null) return;
      final saved = [
        for (final j in (jsonDecode(raw) as List).whereType<Map>())
          MailItem.fromJson(j.cast<String, Object?>()),
      ];
      // O que entrou enquanto lia o disco continua na fila.
      final known = {for (final item in _items) item.id};
      _items.insertAll(0, saved.where((item) => !known.contains(item.id)));
      notifyListeners();
    } catch (_) {
      // Fila estragada não pode impedir o aplicativo de abrir.
    }
  }

  /// Os de quem está usando, para este aviso.
  List<MailItem> of(String actorId, [String? noticeId]) => [
    for (final item in _items)
      if (item.actorId == actorId &&
          (noticeId == null || item.noticeId == noticeId))
        item,
  ];

  int waiting(String actorId) =>
      of(actorId).where((item) => item.refused == null).length;

  Future<void> add({
    required String actorId,
    required String noticeId,
    required String path,
    required Map<String, Object?> body,
    String resource = 'notices',
    String? label,
  }) {
    final id = const Uuid().v7();
    _items.add(
      MailItem(
        id: id,
        actorId: actorId,
        noticeId: noticeId,
        path: path,
        body: {if (path == 'replies') 'id': id, ...body},
        createdAt: DateTime.now(),
        resource: resource,
        label: label,
      ),
    );
    return _changed();
  }

  Future<void> discard(String id) {
    _items.removeWhere((item) => item.id == id);
    return _changed();
  }

  Future<void> _changed() async {
    notifyListeners();
    if (readOnly) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _key,
      jsonEncode([for (final item in _items) item.toJson()]),
    );
  }

  /// [waits] diz se o aviso ainda não subiu: o recado dele vai depois. Um envio
  /// por vez; quem chama durante um espera por ele.
  Future<void> flush({
    required http.Client client,
    required String baseUrl,
    required Map<String, String> headers,
    required String actorId,
    required bool Function(String noticeId) waits,
  }) => _sending ??= _flush(
    client,
    baseUrl,
    headers,
    actorId,
    waits,
  ).whenComplete(() => _sending = null);

  Future<void> _flush(
    http.Client client,
    String baseUrl,
    Map<String, String> headers,
    String actorId,
    bool Function(String) waits,
  ) async {
    final tried = <String>{};
    while (true) {
      final item = of(actorId)
          .where(
            (i) =>
                i.refused == null &&
                !tried.contains(i.id) &&
                !waits(i.noticeId),
          )
          .firstOrNull;
      if (item == null) return;
      tried.add(item.id);
      final http.Response res;
      try {
        res = await client
            .post(
              Uri.parse(
                '$baseUrl/v1/${item.resource}/${item.noticeId}/${item.path}',
              ),
              headers: {'content-type': 'application/json', ...headers},
              body: jsonEncode(item.body),
            )
            .timeout(const Duration(seconds: 15));
      } catch (_) {
        return;
      }
      if (res.statusCode == 200 || res.statusCode == 201) {
        await discard(item.id);
      } else if (const {400, 403, 404, 409}.contains(res.statusCode) &&
          !res.body.contains('ERR-ORG-SUSPENDED')) {
        item.refused = res.statusCode;
        await _changed();
      } else {
        return;
      }
    }
  }
}
