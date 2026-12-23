import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/announcements.dart';
import '../../core/services.dart';
import '../../core/sync/sync_service.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/common.dart';

/// Comunicado da plataforma no Início: um por vez, o mais novo. Só fala no
/// toque em "Ouvir" e só existe no Início, nunca sobre tela de campo.
class AnnouncementCard extends StatefulWidget {
  const AnnouncementCard({super.key});

  @override
  State<AnnouncementCard> createState() => _AnnouncementCardState();
}

class _AnnouncementCardState extends State<AnnouncementCard> {
  AppServices? _services;
  late final AppLifecycleListener _life = AppLifecycleListener(
    // Pode ter sido fechado no site enquanto o app estava guardado.
    onResume: () => unawaited(_services!.announcements.refresh(now: true)),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_services != null) return;
    final services = _services = Services.of(context);
    services.sync.addListener(_follow);
    _life;
    unawaited(services.announcements.refresh());
  }

  void _follow() {
    if (_services!.sync.connectivity == ConnectivityState.offline) return;
    unawaited(_services!.announcements.refresh());
  }

  @override
  void dispose() {
    _services?.sync.removeListener(_follow);
    _life.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    return ListenableBuilder(
      listenable: services.announcements,
      builder: (context, _) {
        final one = services.announcements.open.firstOrNull;
        if (one == null) return const SizedBox.shrink();
        // A chave fecha o "Ler tudo" quando entra outro comunicado.
        return _Card(one, key: ValueKey('announcement-${one.id}'));
      },
    );
  }
}

/// Recolhido, o comunicado ocupa poucas linhas para as tarefas continuarem à
/// vista; o toque no texto (ou em "Ler tudo") abre o resto. "Ouvir" lê inteiro.
class _Card extends StatefulWidget {
  const _Card(this.one, {super.key});

  final Announcement one;

  @override
  State<_Card> createState() => _CardState();
}

class _CardState extends State<_Card> {
  bool _whole = false;

  @override
  Widget build(BuildContext context) {
    final services = Services.of(context);
    final t = Theme.of(context).textTheme;
    final one = widget.one;
    // Texto curto já cabe: não precisa de "Ler tudo".
    final long = one.title.length > 30 || one.body.length > 40;
    Widget text(String value, TextStyle? style) => Text(
      value,
      style: style,
      maxLines: _whole ? null : 1,
      overflow: _whole ? null : TextOverflow.ellipsis,
    );
    Widget more(String label) =>
        Text(label, style: t.titleSmall!.copyWith(color: TaColors.pastureInk));

    return Padding(
      padding: const EdgeInsets.only(bottom: TaSpace.md),
      child: TaCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Sem tinta no toque: o Início do motorista não tem `Material`.
            GestureDetector(
              key: const ValueKey('announcement-more'),
              behavior: HitTestBehavior.opaque,
              onTap: long ? () => setState(() => _whole = !_whole) : null,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.campaign, size: 28, color: TaColors.ink),
                      const SizedBox(width: TaSpace.sm),
                      Expanded(child: text(one.title, t.titleMedium)),
                    ],
                  ),
                  if (_whole) ...[
                    text(one.body, t.bodyLarge),
                    more('Mostrar menos'),
                  ] else
                    Row(
                      children: [
                        Expanded(child: text(one.body, t.bodyLarge)),
                        if (long) ...[
                          const SizedBox(width: TaSpace.sm),
                          more('Ler tudo'),
                        ],
                      ],
                    ),
                ],
              ),
            ),
            const SizedBox(height: TaSpace.xs),
            Row(
              children: [
                ListenButton('${one.title}. ${one.body}', onDark: false),
                const SizedBox(width: TaSpace.sm),
                Expanded(
                  child: OutlinedButton.icon(
                    key: const ValueKey('announcement-close'),
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, 64),
                      padding: const EdgeInsets.symmetric(
                        horizontal: TaSpace.sm,
                      ),
                    ),
                    onPressed: () {
                      unawaited(services.voice.stop());
                      unawaited(services.announcements.dismiss(one.id));
                    },
                    icon: const Icon(Icons.close),
                    label: const Text('Fechar'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
