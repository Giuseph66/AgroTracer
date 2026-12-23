import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../sync/entry_words.dart' show whenWords;

/// Mesmos papéis que a API deixa responder.
const _talkers = {'OPER', 'PROD', 'TECN', 'VETE', 'ADMO', 'ADMP'};

/// Respostas prontas, para quem não escreve.
const _quick = ['Já vou', 'Já fiz', 'Não consegui', 'Preciso de ajuda'];

/// Conversas guardadas no aparelho, para ler sem internet.
const talkPrefix = 'traceagro.notice-talk.v1.';

/// Um aviso aberto no aplicativo: o que foi dito e a resposta, que sai quando
/// houver internet.
class NoticeTalkScreen extends StatefulWidget {
  const NoticeTalkScreen({
    super.key,
    required this.noticeId,
    required this.title,
    required this.about,
  });

  final String noticeId;

  /// O que foi avisado ("Cerca quebrada").
  final String title;

  /// De quem ou de onde, quando se sabe.
  final String? about;

  @override
  State<NoticeTalkScreen> createState() => _NoticeTalkScreenState();
}

class _NoticeTalkScreenState extends State<NoticeTalkScreen> {
  Map<String, Object?>? _detail;
  bool _loading = true;
  String? _answer;
  bool _writing = false;
  final _text = TextEditingController();
  AppServices? _services;
  int _queued = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_services != null) return;
    final services = _services = Services.of(context);
    services.mail.addListener(_followMail);
    _queued = _mine(services).length;
    unawaited(_load(services));
  }

  @override
  void dispose() {
    _services?.mail.removeListener(_followMail);
    _text.dispose();
    super.dispose();
  }

  List<Object> _mine(AppServices services) =>
      services.mail.of(services.outbox.identity.actorId, widget.noticeId);

  /// Algo saiu da fila: o servidor tem a conversa nova.
  void _followMail() {
    final services = _services!;
    final queued = _mine(services).length;
    if (queued < _queued) unawaited(_load(services));
    _queued = queued;
    if (mounted) setState(() {});
  }

  Future<void> _load(AppServices services) async {
    final key =
        '$talkPrefix${services.outbox.identity.actorId}.${widget.noticeId}';
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(key);
    if (saved != null && _detail == null && mounted) {
      setState(
        () => _detail = (jsonDecode(saved) as Map).cast<String, Object?>(),
      );
    }
    try {
      final fresh = await services.api.readObject(
        '/v1/notices/${widget.noticeId}',
      );
      // O telefone não fica guardado junto da conversa.
      fresh.remove('phone');
      await prefs.setString(key, jsonEncode(fresh));
      if (mounted) setState(() => _detail = fresh);
    } catch (_) {
      // Fica o guardado.
    }
    if (mounted) setState(() => _loading = false);
  }

  void _send() {
    final services = Services.of(context);
    final body = (_writing ? _text.text : _answer ?? '').trim();
    if (body.isEmpty) return;
    unawaited(
      services.mail
          .add(
            actorId: services.outbox.identity.actorId,
            noticeId: widget.noticeId,
            path: 'replies',
            body: {'body': body},
          )
          .then((_) => services.sync.sync()),
    );
    setState(() {
      _answer = null;
      _writing = false;
      _text.clear();
    });
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final t = Theme.of(context).textTheme;
    final actorId = services.outbox.identity.actorId;
    final detail = _detail;
    final talk = [
      for (final one in (detail?['talk'] as List?) ?? const [])
        (one as Map).cast<String, Object?>(),
    ];
    final sentIds = {for (final one in talk) one['id']};
    final queued = services.mail.of(actorId, widget.noticeId);
    final replies = queued.where((i) => i.isReply && !sentIds.contains(i.id));
    final photo = queued.where((i) => i.isPhoto).firstOrNull;
    final place = (detail?['place'] as Map?)?.cast<String, Object?>();
    final gap = detail != null
        ? null
        : _loading
        ? 'Procurando a conversa.'
        : 'Sem internet: não sei o que já responderam.';
    final canTalk = services.auth.hasAnyRole(_talkers);
    final note = (detail?['note'] as String?)?.trim() ?? '';
    final body = (_writing ? _text.text : _answer ?? '').trim();

    Widget bubble(String text, String foot, {Widget? action}) => Padding(
      padding: const EdgeInsets.only(bottom: TaSpace.sm),
      child: TaCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(text, style: t.titleLarge),
            Text(foot, style: t.bodyMedium),
            ?action,
          ],
        ),
      ),
    );

    return GuidedPage(
      title: 'Conversa',
      question: widget.title,
      hint: widget.about,
      speech: [
        widget.title,
        ?widget.about,
        if (note.isNotEmpty) note,
        ?gap,
        for (final one in talk) '${one['author']} disse: ${one['body']}',
        for (final item in replies) 'Você respondeu: ${item.body['body']}',
      ].join('. '),
      footer: canTalk
          ? FilledButton.icon(
              key: const ValueKey('talk-send'),
              style: FilledButton.styleFrom(minimumSize: const Size(0, 72)),
              onPressed: body.isEmpty ? null : _send,
              icon: const Icon(Icons.send),
              label: const Text('Mandar resposta'),
            )
          : null,
      children: [
        if (note.isNotEmpty) ...[
          Text('"$note"', style: t.titleLarge),
          const SizedBox(height: TaSpace.sm),
        ],
        if (photo != null)
          bubble(
            photo.refused == null
                ? 'A foto ainda vai subir.'
                : 'A foto não foi aceita.',
            'Sua foto',
            action: photo.refused == null
                ? null
                : TextButton(
                    onPressed: () => services.mail.discard(photo.id),
                    child: const Text('Apagar a foto'),
                  ),
          )
        else if (detail?['hasPhoto'] == true)
          Text('Este aviso tem foto. Veja no site.', style: t.bodyLarge),
        if (place != null)
          Padding(
            padding: const EdgeInsets.only(bottom: TaSpace.md),
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 72)),
              onPressed: () => services.openUri(
                Uri.parse(
                  'geo:${place['lat']},${place['lon']}'
                  '?q=${place['lat']},${place['lon']}',
                ),
              ),
              icon: const Icon(Icons.place),
              label: const Text(
                'Abrir o lugar no mapa',
                textAlign: TextAlign.center,
              ),
            ),
          ),
        if (gap != null) Text(gap, style: t.bodyLarge),
        for (final one in talk)
          bubble(
            one['body'] as String,
            '${one['authorId'] == actorId ? 'Você' : one['author']}, '
            '${whenWords(DateTime.parse(one['createdAt'] as String).toLocal())}',
          ),
        for (final item in replies)
          bubble(
            item.body['body'] as String,
            item.refused == null
                ? 'Você. Esperando internet.'
                : 'Você. Não foi aceita.',
            action: item.refused == null
                ? null
                : TextButton(
                    onPressed: () => services.mail.discard(item.id),
                    child: const Text('Apagar esta resposta'),
                  ),
          ),
        if (canTalk) ...[
          const SizedBox(height: TaSpace.md),
          Text('Sua resposta', style: t.titleLarge),
          const SizedBox(height: TaSpace.sm),
          if (_writing)
            TextField(
              key: const ValueKey('talk-text'),
              controller: _text,
              autofocus: true,
              minLines: 2,
              maxLines: 4,
              inputFormatters: [LengthLimitingTextInputFormatter(500)],
              style: t.titleMedium,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: 'Resposta',
                filled: true,
                fillColor: TaColors.paper,
                border: const OutlineInputBorder(),
              ),
            )
          else
            GuidedList(
              children: [
                for (final text in _quick)
                  GuidedChoice(
                    key: ValueKey('talk-quick-$text'),
                    label: text,
                    selected: _answer == text,
                    onTap: () => setState(() => _answer = text),
                  ),
                OutlinedButton.icon(
                  key: const ValueKey('talk-write'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 72),
                  ),
                  onPressed: () => setState(() => _writing = true),
                  icon: const Icon(Icons.edit_outlined),
                  label: const Text('Escrever', textAlign: TextAlign.center),
                ),
              ],
            ),
        ],
      ],
    );
  }
}
