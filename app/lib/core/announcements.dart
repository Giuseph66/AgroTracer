import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../data/api_client.dart';

typedef Announcement = ({String id, String title, String body});

/// O que a plataforma comunicou e esta pessoa ainda não fechou. O último fica
/// no aparelho para aparecer sem internet; fechar sem internet vale na hora e
/// sobe depois, para o site não mostrar de novo.
class Announcements extends ChangeNotifier {
  Announcements({
    required this.api,
    required this.actorId,
    required this.enabled,
  });

  static const _prefix = 'traceagro.announcements.v1.';

  final ApiClient Function() api;
  final String Function() actorId;

  /// Falso sem sessão, suspenso ou com a senha por trocar.
  final bool Function() enabled;

  String? _actor;
  List<Announcement> _list = [];
  Set<String> _closed = {};

  /// Fechados nesta abertura: uma busca que já ia no caminho não os traz de
  /// volta.
  final _gone = <String>{};
  DateTime? _next;
  Future<void>? _running;
  bool _disposed = false;

  /// O mais novo primeiro, como a API manda.
  List<Announcement> get open =>
      _actor == actorId() ? List.unmodifiable(_list) : const [];

  /// Busca e manda o que ficou por fechar. Chamar à vontade: fora de hora
  /// ([now] falso) não faz nada.
  Future<void> refresh({bool now = false}) {
    if (!enabled()) return Future.value();
    final due = _next == null || DateTime.now().isAfter(_next!);
    if (!now && !due && _actor == actorId()) return Future.value();
    return _running ??= _refresh().whenComplete(() => _running = null);
  }

  Future<void> _refresh() async {
    final actor = actorId();
    if (_actor != actor) await _restore(actor);
    _next = DateTime.now().add(const Duration(minutes: 1));
    try {
      await _sendClosed(actor);
      final fresh = await api().announcements();
      if (actor != actorId()) return;
      _list = [
        for (final one in fresh)
          if (!_closed.contains(one['id']) && !_gone.contains(one['id']))
            _read(one),
      ];
      _next = DateTime.now().add(const Duration(minutes: 5));
      await _save(actor);
      _notify();
    } catch (_) {
      // Sem rede fica o último que chegou.
    }
  }

  Future<void> dismiss(String id) async {
    final actor = actorId();
    _list = [
      for (final one in _list)
        if (one.id != id) one,
    ];
    _closed.add(id);
    _gone.add(id);
    _notify();
    await _save(actor);
    try {
      await _sendClosed(actor);
    } catch (_) {
      // Fica guardado para a próxima vez.
    }
  }

  Future<void> _sendClosed(String actor) async {
    for (final id in _closed.toList()) {
      if (actor != actorId()) return;
      if (!await api().dismissAnnouncement(id)) return;
      _closed.remove(id);
      await _save(actor);
    }
  }

  static Announcement _read(Map<String, Object?> j) => (
    id: j['id'] as String,
    title: j['title'] as String,
    body: j['body'] as String,
  );

  Future<void> _restore(String actor) async {
    _actor = actor;
    _list = [];
    _closed = {};
    try {
      final raw = (await SharedPreferences.getInstance()).getString(
        '$_prefix$actor',
      );
      if (raw != null) {
        final saved = (jsonDecode(raw) as Map).cast<String, Object?>();
        _closed = {...(saved['closed'] as List).cast<String>()};
        _list = [
          for (final one in saved['list'] as List)
            _read((one as Map).cast<String, Object?>()),
        ];
      }
    } catch (_) {
      // Guardado estragado: busca de novo.
    }
    _notify();
  }

  Future<void> _save(String actor) async {
    if (actor != _actor) return;
    await (await SharedPreferences.getInstance()).setString(
      '$_prefix$actor',
      jsonEncode({
        'closed': _closed.toList(),
        'list': [
          for (final one in _list)
            {'id': one.id, 'title': one.title, 'body': one.body},
        ],
      }),
    );
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
