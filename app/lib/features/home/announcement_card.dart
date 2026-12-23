import 'dart:async';

import 'package:flutter/material.dart';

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
    final t = Theme.of(context).textTheme;
    return ListenableBuilder(
      listenable: services.announcements,
      builder: (context, _) {
        final one = services.announcements.open.firstOrNull;
        if (one == null) return const SizedBox.shrink();
        return Padding(
          padding: const EdgeInsets.only(bottom: TaSpace.md),
          child: TaCard(
            key: ValueKey('announcement-${one.id}'),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.campaign, size: 28, color: TaColors.ink),
                    const SizedBox(width: TaSpace.sm),
                    Expanded(child: Text(one.title, style: t.titleMedium)),
                  ],
                ),
                const SizedBox(height: TaSpace.xs),
                Text(one.body, style: t.bodyLarge),
                const SizedBox(height: TaSpace.sm),
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: TaSpace.sm,
                  runSpacing: TaSpace.sm,
                  children: [
                    ListenButton('${one.title}. ${one.body}', onDark: false),
                    OutlinedButton.icon(
                      key: const ValueKey('announcement-close'),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(120, 64),
                      ),
                      onPressed: () {
                        unawaited(services.voice.stop());
                        unawaited(services.announcements.dismiss(one.id));
                      },
                      icon: const Icon(Icons.close),
                      label: const Text('Fechar'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
