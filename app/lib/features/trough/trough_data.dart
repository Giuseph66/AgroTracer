import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../../core/services.dart';
import '../../core/sync/outbox.dart';
import '../../domain/models.dart';

/// Um degrau da escala de cocho, como a fazenda definiu em Ajustes no site.
class TroughGrade {
  const TroughGrade(this.score, this.label, this.adjustPct);

  final num score;
  final String label;

  /// Quanto mexer no trato; nulo = conferir a leitura antes de mexer.
  final num? adjustPct;

  /// "0,5", como se escreve e se fala.
  String get scoreText => troughScoreText(score);

  /// Grau que a API recusaria (ERR-COC-001) não entra na escala.
  static TroughGrade? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final score = raw['score'];
    final label = raw['label'];
    final adjust = raw['adjustPct'];
    if (score is! num || score < 0 || score > 5 || score * 2 % 1 != 0) {
      return null;
    }
    if (label is! String || label.trim().isEmpty) return null;
    final text = label.trim();
    return TroughGrade(
      score,
      text.length > 120 ? text.substring(0, 120) : text,
      adjust is num ? adjust : null,
    );
  }

  Map<String, Object?> toJson() => {
    'score': score,
    'label': label,
    'adjustPct': adjustPct,
  };
}

String troughScoreText(num score) => score == score.truncate()
    ? '${score.toInt()}'
    : '$score'.replaceAll('.', ',');

/// Vale até a escala da fazenda chegar. Igual ao padrão da API
/// (`settings.service.ts`; tabela Elanco, 2013).
const defaultTroughScale = [
  TroughGrade(0, 'Cocho lambido', 5),
  TroughGrade(0.5, 'Limpo, menos de 2% de sobra', 0),
  TroughGrade(1, 'Perto de 10% de sobra', 0),
  TroughGrade(2, 'Perto de 20% de sobra', -20),
  TroughGrade(3, 'Metade ou mais de sobra', null),
];

/// Hora do trato. As mesmas divisas de `whenWords`.
enum TroughMoment {
  morning('MORNING', 'de manhã'),
  afternoon('AFTERNOON', 'à tarde'),
  night('NIGHT', 'à noite');

  const TroughMoment(this.wireName, this.words);

  final String wireName;
  final String words;

  static TroughMoment at(DateTime time) => time.hour < 12
      ? morning
      : time.hour < 18
      ? afternoon
      : night;
}

/// O que o aparelho sabe da ronda de hoje: a escala e quem já foi lido.
class TroughBoard {
  const TroughBoard({
    this.scale = defaultTroughScale,
    this.server = const {},
    this.day = '',
  });

  final List<TroughGrade> scale;

  /// Leituras de hoje que o servidor contou: pasto → momento → nota.
  final Map<String, Map<String, num>> server;

  /// Dia (deste aparelho) a que [server] se refere.
  final String day;

  /// Notas de hoje por pasto, somando o que ainda está na fila. A chave é o
  /// pasto e o momento: a mesma leitura, já aceita, não conta duas vezes.
  Map<String, Map<String, num>> today(
    Iterable<OutboxEntry> entries,
    String propertyId,
    DateTime now,
  ) {
    final all = <String, Map<String, num>>{
      if (day == _dayKey(now))
        for (final e in server.entries) e.key: {...e.value},
    };
    // A fila vem do mais novo: a releitura vale mais que a primeira.
    for (final entry in entries.toList().reversed) {
      final envelope = entry.envelope;
      if (entry.kind != EventKind.troughReading ||
          entry.needsAttention ||
          envelope.propertyId != propertyId ||
          _dayKey(envelope.occurredAt.toLocal()) != _dayKey(now)) {
        continue;
      }
      final moment = envelope.payload['moment'] as String;
      (all[envelope.subjectId] ??= {})[moment] =
          envelope.payload['score'] as num;
    }
    return all;
  }
}

String _dayKey(DateTime d) => '${d.year}-${d.month}-${d.day}';

/// Escala e leituras de hoje, guardadas no aparelho: a ronda não depende de
/// internet. API antiga, sem estas rotas, deixa valer o padrão.
class TroughReader {
  TroughReader(this.services);

  final AppServices services;

  String get _scaleKey =>
      'traceagro.trough.scale.v1.${services.auth.identity.organizationId}';
  String get _todayKey =>
      'traceagro.trough.today.v1.${services.auth.identity.propertyId}';

  Future<TroughBoard> cached() async {
    final keys = (_scaleKey, _todayKey);
    final prefs = await SharedPreferences.getInstance();
    var scale = defaultTroughScale;
    try {
      final raw = prefs.getString(keys.$1);
      if (raw != null) scale = _scale(jsonDecode(raw)) ?? scale;
    } catch (_) {
      // Escala guardada com defeito: vale o padrão.
    }
    try {
      final saved = jsonDecode(prefs.getString(keys.$2)!) as Map;
      return TroughBoard(
        scale: scale,
        day: saved['day'] as String,
        server: {
          for (final e in (saved['read'] as Map).entries)
            e.key as String: (e.value as Map).cast<String, num>(),
        },
      );
    } catch (_) {
      return TroughBoard(scale: scale);
    }
  }

  /// Cada resposta entra sozinha: sem uma delas vale o que já se tinha.
  Future<TroughBoard> fetch() async {
    final keys = (_scaleKey, _todayKey);
    final prefs = await SharedPreferences.getInstance();
    await Future.wait([
      _store(prefs, keys.$1, '/v1/settings', (data) {
        final scale = _scale((data['values'] as Map)['trough.scale']);
        return scale?.map((g) => g.toJson()).toList();
      }),
      _store(
        prefs,
        keys.$2,
        '/v1/trough/today',
        (data) => {
          'day': _dayKey(DateTime.now()),
          'read': {
            for (final p in (data['paddocks'] as List).cast<Map>())
              if (p['today'] case final Map today when today.isNotEmpty)
                p['id'] as String: {
                  for (final e in today.entries)
                    if (e.value case {'score': final Object raw})
                      e.key as String: ?num.tryParse('$raw'),
                },
          },
        },
      ),
    ]);
    return cached();
  }

  Future<void> _store(
    SharedPreferences prefs,
    String key,
    String path,
    Object? Function(Map<String, Object?> data) pick,
  ) async {
    try {
      final value = pick(await services.api.readObject(path));
      if (value != null) await prefs.setString(key, jsonEncode(value));
    } catch (_) {
      // Sem internet ou API sem a rota: fica o que estava guardado.
    }
  }

  static List<TroughGrade>? _scale(Object? raw) {
    if (raw is! List) return null;
    final grades = raw.map(TroughGrade.fromJson).nonNulls.toList()
      ..sort((a, b) => a.score.compareTo(b.score));
    return grades.isEmpty ? null : grades;
  }
}
