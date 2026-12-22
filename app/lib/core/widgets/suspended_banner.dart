import 'package:flutter/material.dart';

import '../services.dart';
import '../theme/tokens.dart';
import '../voice/voice.dart';

const suspendedMessage =
    'O acesso da fazenda está parado. O que você registrar fica guardado '
    'aqui. Fale com quem cuida da fazenda.';

/// Cliente suspenso: não é erro de quem está no curral e nada se perde. Fica no
/// alto até liberarem, e é dito uma vez para quem não lê.
class SuspendedBanner extends StatefulWidget {
  const SuspendedBanner({super.key});

  @override
  State<SuspendedBanner> createState() => _SuspendedBannerState();
}

class _SuspendedBannerState extends State<SuspendedBanner> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final voice = Services.of(context).voice;
      if (voice.auto) voice.speak(suspendedMessage);
    });
  }

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Container(
      color: TaColors.pasture,
      padding: EdgeInsets.fromLTRB(
        TaSpace.md,
        MediaQuery.paddingOf(context).top + TaSpace.sm,
        TaSpace.md,
        TaSpace.sm,
      ),
      // Letra grande em tela baixa: o aviso rola em vez de tomar o app.
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * .4,
      ),
      child: SingleChildScrollView(
        child: Row(
          children: [
            Icon(Icons.pause_circle, size: 48, color: TaColors.tagYellow),
            const SizedBox(width: TaSpace.md),
            Expanded(
              child: Text(
                suspendedMessage,
                style: Theme.of(
                  context,
                ).textTheme.titleMedium!.copyWith(color: TaColors.paperInk),
              ),
            ),
            const SizedBox(width: TaSpace.sm),
            const ListenButton(suspendedMessage),
          ],
        ),
      ),
    ),
  );
}
