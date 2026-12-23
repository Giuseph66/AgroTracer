import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/auth/auth_session.dart';
import '../../core/sync/field_mail.dart';
import '../../core/ui_profile/ui_access.dart';

const _taskRoles = {'OPER', 'PROD', 'TECN', 'VETE', 'ADMO', 'ADMP'};

/// Quem trabalha na fazenda (mesma regra da API). Motorista, certificadora e
/// frigorífico não têm tarefa.
const tasksAccess = UiAccess(
  roles: _taskRoles,
  legacyRoles: _taskRoles,
  area: 'NOTICES',
);

/// Última lista guardada, por pessoa e fazenda.
const tasksPrefix = 'traceagro.tasks.v1.';

class TeamTask {
  const TeamTask({
    required this.id,
    required this.title,
    required this.dueOn,
    this.assigned = false,
    this.animal = false,
    this.tag,
    this.paddock,
  });

  factory TeamTask.fromJson(Map j) => TeamTask(
    id: j['id'] as String,
    title: j['title'] as String,
    dueOn: j['dueOn'] as String,
    assigned: j['assigneeId'] != null,
    animal: j['animalId'] != null,
    tag: j['visualTagNumber'] as String?,
    paddock: j['paddockName'] as String?,
  );

  final String id;
  final String title;

  /// `aaaa-mm-dd`.
  final String dueOn;

  /// Pedida a esta pessoa, e não a qualquer um.
  final bool assigned;
  final bool animal;
  final String? tag;
  final String? paddock;

  /// Pelo dia do aparelho: a lista guardada envelhece sem internet.
  bool lateOn(DateTime now) => dueOn.compareTo(_day(now)) < 0;
  bool todayOn(DateTime now) => dueOn == _day(now);

  static String _day(DateTime now) => DateFormat('yyyy-MM-dd').format(now);
}

/// Tarefas de quem está usando, na fazenda em foco. A marca de feito vai pela
/// fila de recados ([FieldMail]) e sai quando há internet.
class TaskBoard extends ChangeNotifier {
  TaskBoard({required this.auth, required this.mail, required this.fetch}) {
    mail.addListener(notifyListeners);
  }

  final AuthSession auth;
  final FieldMail mail;
  final Future<List<Object?>> Function() fetch;

  @override
  void dispose() {
    mail.removeListener(notifyListeners);
    super.dispose();
  }

  String? _key;
  List<Map<String, Object?>>? _saved;

  /// Marcadas aqui: uma resposta pedida antes do envio não as traz de volta.
  final _marked = <String>{};

  bool _loading = false;
  bool get loading => _loading;

  /// A última busca não chegou ao servidor: o que se vê é o guardado.
  bool _stale = false;
  bool get stale => _stale;

  String get _actor => auth.identity.actorId;

  Iterable<MailItem> get _queued => mail.of(_actor).where((i) => i.isTaskDone);

  /// Nulo quando o aparelho ainda não sabe: não é o mesmo que nenhuma.
  List<TeamTask>? get open {
    final saved = _saved;
    if (saved == null) return null;
    final hidden = {..._marked, for (final item in _queued) item.noticeId};
    // A API já manda por data; a atrasada vem primeiro.
    return [
      for (final j in saved)
        if (!hidden.contains(j['id'])) TeamTask.fromJson(j),
    ];
  }

  /// Marcas que o servidor não aceitou: cancelada ou passou para outra pessoa.
  List<MailItem> get refused => [
    for (final item in _queued)
      if (item.refused != null) item,
  ];

  Future<void> load() async {
    final key = '$tasksPrefix$_actor.${auth.identity.propertyId}';
    if (key != _key) {
      _key = key;
      _saved = null;
      _marked.clear();
      _stale = false;
    }
    // O que ainda está na fila já conta como feito, também depois de reabrir:
    // a lista pode chegar antes de a marca subir.
    _marked.addAll(_queued.map((item) => item.noticeId));
    _loading = true;
    notifyListeners();
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(key);
    if (key != _key) return;
    if (_saved == null && raw != null) {
      try {
        _saved = _parse(jsonDecode(raw) as List);
        notifyListeners();
      } catch (_) {
        // Lista estragada: busca de novo.
      }
    }
    try {
      final list = _parse(await fetch());
      // Trocou de pessoa ou de fazenda no caminho: a resposta não é desta.
      if (key != _key) return;
      _saved = list;
      _stale = false;
      await _keep();
    } catch (_) {
      if (key != _key) return;
      _stale = true;
    }
    _loading = false;
    notifyListeners();
  }

  Future<void> markDone(TeamTask task) async {
    if (_queued.any((item) => item.noticeId == task.id)) return;
    _marked.add(task.id);
    final queued = mail.add(
      actorId: _actor,
      resource: 'tasks',
      noticeId: task.id,
      path: 'done',
      label: task.title,
      body: {'doneAt': DateTime.now().toUtc().toIso8601String()},
    );
    await queued;
    await _keep();
  }

  /// "Entendi": tira o recado recusado e pergunta de novo como a tarefa está.
  Future<void> dismiss(MailItem item) async {
    _marked.remove(item.noticeId);
    await mail.discard(item.id);
    await load();
  }

  void reset() {
    _key = null;
    _saved = null;
    _marked.clear();
    _loading = false;
    _stale = false;
  }

  Future<void> _keep() async {
    final key = _key;
    final saved = _saved;
    if (key == null || saved == null) return;
    _saved = [
      for (final j in saved)
        if (!_marked.contains(j['id'])) j,
    ];
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key, jsonEncode(_saved));
  }

  static List<Map<String, Object?>> _parse(List raw) => [
    for (final j in raw.whereType<Map>()) j.cast<String, Object?>(),
  ];
}
