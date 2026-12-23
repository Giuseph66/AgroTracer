import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';

/// Recado que não é fato do rebanho: a resposta da conversa e o lugar de um
/// aviso, e a marca de tarefa feita. Não entra na fila de eventos nem gasta a
/// sequência do aparelho.
/// Recado sobre um aviso que não é fato do rebanho: a resposta da conversa, o
/// lugar e a foto. Não entra na fila de eventos nem gasta a sequência do
/// aparelho.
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
  /// `replies`, `place` ou `photo`, o fim do endereço.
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
  bool get isReply => path == 'replies';
  bool get isPhoto => path == 'photo';

  /// A foto fica em arquivo; a fila guarda só o caminho.
  File get photo => File(body['file'] as String);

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
  Future<void>? _sendingPhotos;

  /// Foto pesa: depois de uma falha a próxima tentativa espera, cada vez mais,
  /// para não gastar os dados do celular a cada volta.
  DateTime? _photosAfter;
  Duration _photoWait = Duration.zero;

  static const _firstWait = Duration(seconds: 30);
  static const _longestWait = Duration(minutes: 15);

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
    // Foto nova não espera pela falha da anterior.
    if (path == 'photo') _photosAfter = null;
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

  /// Tira da fila. O arquivo da foto vai junto, mesmo no envio com o app
  /// fechado: é por ele faltar que o aplicativo sabe que já foi.
  Future<void> discard(String id) {
    for (final item in _items) {
      if (item.id == id && item.isPhoto) deletePhoto(item.photo.path);
    }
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

  static void deletePhoto(String path) {
    try {
      File(path).deleteSync();
    } on FileSystemException {
      // Já não existe.
    }
  }

  /// [waits] diz se o aviso ainda não subiu: o recado dele vai depois. Um envio
  /// por vez; quem chama durante um espera por ele. As fotos ([photos]) têm a
  /// sua vez à parte: demoram, e não podem segurar o resto.
  Future<void> flush({
    required http.Client client,
    required String baseUrl,
    required Map<String, String> headers,
    required String actorId,
    required bool Function(String noticeId) waits,
    bool photos = false,
    bool force = false,
  }) {
    // [force] é o pedido da pessoa: não espera o intervalo.
    if (photos && !force && (_photosAfter?.isAfter(DateTime.now()) ?? false)) {
      return _sendingPhotos ?? Future.value();
    }
    Future<void> run() =>
        _flush(client, baseUrl, headers, actorId, waits, photos);
    return photos
        ? _sendingPhotos ??= run().whenComplete(() => _sendingPhotos = null)
        : _sending ??= run().whenComplete(() => _sending = null);
  }

  Future<void> _flush(
    http.Client client,
    String baseUrl,
    Map<String, String> headers,
    String actorId,
    bool Function(String) waits,
    bool photos,
  ) async {
    final tried = <String>{};
    while (true) {
      final item = of(actorId)
          .where(
            (i) =>
                i.isPhoto == photos &&
                i.refused == null &&
                !tried.contains(i.id) &&
                !waits(i.noticeId),
          )
          .firstOrNull;
      if (item == null) return;
      tried.add(item.id);
      // Sem o arquivo, o envio com o aplicativo fechado já levou a foto.
      if (item.isPhoto && !item.photo.existsSync()) {
        await discard(item.id);
        continue;
      }
      final http.Response res;
      try {
        res = await client
            .post(
              Uri.parse(
                '$baseUrl/v1/${item.resource}/${item.noticeId}/${item.path}',
              ),
              headers: {'content-type': 'application/json', ...headers},
              body: jsonEncode(item.body),
              Uri.parse('$baseUrl/v1/notices/${item.noticeId}/${item.path}'),
              headers: {
                'content-type': item.isPhoto
                    ? 'application/octet-stream'
                    : 'application/json',
                ...headers,
              },
              body: item.isPhoto
                  ? item.photo.readAsBytesSync()
                  : jsonEncode(item.body),
            )
            .timeout(Duration(seconds: item.isPhoto ? 90 : 15));
      } catch (_) {
        if (photos) _holdPhotos();
        return;
      }
      if (res.statusCode == 200 || res.statusCode == 201) {
        if (photos) _photoWait = Duration.zero;
        await discard(item.id);
      } else if (const {
            400,
            403,
            404,
            409,
            413,
            415,
          }.contains(res.statusCode) &&
          !res.body.contains('ERR-ORG-SUSPENDED')) {
        item.refused = res.statusCode;
        await _changed();
      } else {
        if (photos) _holdPhotos();
        return;
      }
    }
  }

  void _holdPhotos() {
    final next = _photoWait == Duration.zero ? _firstWait : _photoWait * 2;
    _photoWait = next > _longestWait ? _longestWait : next;
    _photosAfter = DateTime.now().add(_photoWait);
  }
}
