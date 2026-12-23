import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/tracking/position_source.dart';
import '../../core/tracking/trip_engine.dart';
import '../../core/tracking/trip_tracker.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../shipment/shipment_data.dart';

/// Como está o rastreio de uma viagem, em palavras de estrada.
enum TrackingState {
  off('Rastreio desligado', 'A fazenda não vê onde você está.'),
  elsewhere(
    'Indo por outra viagem',
    'O celular está mandando a posição de outra viagem, não desta.',
  ),
  on('Rastreio ligado', 'A fazenda vê onde você está.'),
  searching('Rastreio ligado', 'Procurando o GPS.'),
  saving(
    'Sem internet',
    'O caminho fica guardado. Vai sozinho quando a internet voltar.',
  ),
  gpsOff('O GPS está desligado', 'Ligue o local do celular e volte aqui.'),
  denied(
    'O celular não deixou',
    'Toque em Tentar de novo. Depois, em "Durante o uso do app".',
  ),
  deniedForever(
    'O celular não deixou',
    'Abra os ajustes, toque em Permissões, depois em Local, e deixe '
        '"Durante o uso do app".',
  ),
  unsupported(
    'Não achei a posição',
    'Este celular não está dando a posição. Avise a viagem pelo botão.',
  ),
  notUsed('Sem rastreio', 'A fazenda não está usando o rastreio.');

  const TrackingState(this.title, this.body);

  final String title;
  final String body;

  String get speech => '$title. $body';

  /// Falta alguma coisa que só a pessoa resolve.
  bool get blocked => switch (this) {
    gpsOff || denied || deniedForever || unsupported => true,
    _ => false,
  };

  static TrackingState of(TripTracker tracker, String shipmentId) {
    if (!tracker.allowed) return notUsed;
    switch (tracker.blockOf(shipmentId)) {
      case TrackingBlock.gpsOff:
        return gpsOff;
      case TrackingBlock.denied:
        return denied;
      case TrackingBlock.deniedForever:
        return deniedForever;
      case TrackingBlock.unsupported:
        return unsupported;
      case null:
    }
    if (tracker.activeShipmentId != shipmentId) {
      return tracker.activeShipmentId == null ? off : elsewhere;
    }
    if (tracker.searching) return searching;
    return tracker.failing && tracker.waiting > 0 ? saving : on;
  }
}

/// O rastreio dentro do cartão da viagem: como está, em figura, cor e frase, e
/// o botão de ligar ou desligar sempre à vista.
class TrackingPanel extends StatefulWidget {
  const TrackingPanel({super.key, required this.trip});

  final Trip trip;

  @override
  State<TrackingPanel> createState() => _TrackingPanelState();
}

class _TrackingPanelState extends State<TrackingPanel> {
  bool _busy = false;

  /// "há 2 min" anda sozinho.
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 20), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  static String _since(DateTime at) {
    final minutes = DateTime.now().difference(at).inMinutes;
    if (minutes < 1) return 'agora há pouco';
    if (minutes < 60) return 'há $minutes min';
    return 'há ${minutes ~/ 60} h';
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await action();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _turnOn(TripTracker tracker) async {
    final yes = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => TrackingIntroScreen(trip: widget.trip)),
    );
    if (yes == true) await _run(() => tracker.turnOn(widget.trip.id));
  }

  @override
  Widget build(BuildContext context) {
    final tracker = Services.of(context).tracker;
    return ListenableBuilder(
      listenable: tracker,
      builder: (context, _) {
        final state = TrackingState.of(tracker, widget.trip.id);
        final active = tracker.activeShipmentId == widget.trip.id;
        final t = Theme.of(context).textTheme;
        final (icon, color, background) = switch (state) {
          TrackingState.on => (
            Icons.my_location,
            TaColors.sage,
            TaColors.sageBg,
          ),
          TrackingState.searching => (
            Icons.location_searching,
            TaColors.sky,
            TaColors.skyBg,
          ),
          TrackingState.saving => (
            Icons.cloud_off_outlined,
            TaColors.sky,
            TaColors.skyBg,
          ),
          TrackingState.off || TrackingState.elsewhere => (
            Icons.location_off_outlined,
            TaColors.amber,
            TaColors.amberBg,
          ),
          TrackingState.notUsed => (
            Icons.location_off_outlined,
            TaColors.inkSoft,
            TaColors.paperDim,
          ),
          _ => (Icons.location_disabled, TaColors.clay, TaColors.clayBg),
        };
        final sent = tracker.lastSentAt;
        return AnimatedContainer(
          key: ValueKey('tracking-${state.name}'),
          duration: MediaQuery.disableAnimationsOf(context)
              ? Duration.zero
              : const Duration(milliseconds: 250),
          padding: const EdgeInsets.all(TaSpace.md),
          decoration: BoxDecoration(
            color: background,
            borderRadius: const BorderRadius.all(TaRadius.rMd),
            border: Border.all(color: color, width: 2),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              MergeSemantics(
                child: Row(
                  children: [
                    Icon(icon, size: 44, color: color),
                    const SizedBox(width: TaSpace.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(state.title, style: t.titleLarge),
                          Text(state.body, style: t.bodyMedium),
                          if (active && sent != null)
                            Text(
                              'A posição saiu ${_since(sent)}, '
                              'às ${hourFmt.format(sent.toLocal())}',
                              style: t.titleMedium!.copyWith(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              ..._buttons(tracker, state, active),
              if (active && !state.blocked)
                if (tracker.health case final health?) _Missing(tracker, health),
            ],
          ),
        );
      },
    );
  }

  List<Widget> _buttons(TripTracker tracker, TrackingState state, bool active) {
    const gap = SizedBox(height: TaSpace.sm);
    const tall = Size(0, 72);
    Widget fix(String key, IconData icon, String label, VoidCallback onTap) =>
        FilledButton.icon(
          key: ValueKey(key),
          style: FilledButton.styleFrom(minimumSize: tall),
          onPressed: _busy ? null : onTap,
          icon: Icon(icon),
          label: Text(label, textAlign: TextAlign.center),
        );
    return [
      if (state == TrackingState.off || state == TrackingState.elsewhere) ...[
        gap,
        fix(
          'tracking-turn-on',
          Icons.my_location,
          'Ligar rastreio da viagem',
          () => unawaited(_turnOn(tracker)),
        ),
      ],
      if (state == TrackingState.denied) ...[
        gap,
        fix(
          'tracking-retry',
          Icons.refresh,
          'Tentar de novo',
          () => unawaited(_run(() => tracker.turnOn(widget.trip.id))),
        ),
      ],
      if (state == TrackingState.gpsOff ||
          state == TrackingState.deniedForever) ...[
        gap,
        fix(
          'tracking-settings',
          Icons.settings_outlined,
          state == TrackingState.gpsOff ? 'Ligar o GPS' : 'Abrir ajustes',
          () => unawaited(
            _run(() => tracker.openSettings(tracker.blockOf(widget.trip.id)!)),
          ),
        ),
      ],
      if (active || state.blocked) ...[
        gap,
        OutlinedButton.icon(
          key: const ValueKey('tracking-turn-off'),
          style: OutlinedButton.styleFrom(minimumSize: tall),
          onPressed: _busy ? null : () => unawaited(_run(tracker.turnOff)),
          icon: const Icon(Icons.location_off_outlined),
          label: const Text('Desligar rastreio', textAlign: TextAlign.center),
        ),
      ],
    ];
  }
}

/// O que ainda deixa o rastreio frágil com o app fechado: uma coisa de cada vez,
/// com figura, fala e o botão que resolve.
class _Missing extends StatelessWidget {
  const _Missing(this.tracker, this.health);

  final TripTracker tracker;
  final TripHealth health;

  @override
  Widget build(BuildContext context) {
    if (health.complete) return const SizedBox.shrink();
    final (icon, title, body, label, fix) = !health.background
        ? (
            Icons.share_location,
            'Falta "Permitir o tempo todo"',
            'Sem isso a posição pode parar quando o aplicativo fechar. Toque '
                'no botão e escolha "Permitir o tempo todo".',
            'Permitir o tempo todo',
            tracker.askBackground,
          )
        : !health.notices
        ? (
            Icons.notifications_off_outlined,
            'O aviso está desligado',
            'Sem o aviso na barra você não vê que a posição está indo. '
                'Toque no botão e ligue.',
            'Ligar o aviso',
            tracker.openNotices,
          )
        : (
            Icons.battery_alert_outlined,
            'A bateria pode parar o rastreio',
            'Toque no botão, depois em Bateria, e escolha "Sem restrições".',
            'Abrir ajustes',
            tracker.openAppSettings,
          );
    final t = Theme.of(context).textTheme;
    return Padding(
      key: const ValueKey('tracking-missing'),
      padding: const EdgeInsets.only(top: TaSpace.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(icon, size: 40, color: TaColors.clay),
              const SizedBox(width: TaSpace.md),
              Expanded(child: Text(title, style: t.titleMedium)),
              ListenButton('$title. $body', onDark: false),
            ],
          ),
          Text(body, style: t.bodyMedium),
          const SizedBox(height: TaSpace.sm),
          FilledButton.icon(
            key: const ValueKey('tracking-fix-missing'),
            style: FilledButton.styleFrom(minimumSize: const Size(0, 72)),
            onPressed: () => unawaited(fix()),
            icon: Icon(icon),
            label: Text(label, textAlign: TextAlign.center),
          ),
        ],
      ),
    );
  }
}

/// O que o celular manda e para quem, dito antes de o sistema perguntar.
class TrackingIntroScreen extends StatelessWidget {
  const TrackingIntroScreen({super.key, required this.trip});

  final Trip trip;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final farm = trip.originName ?? 'a fazenda';
    return GuidedPage(
      title: 'Rastreio',
      question: 'Mostrar onde o caminhão está?',
      hint:
          'O celular manda a posição do caminhão para $farm, só até a viagem '
          'acabar.',
      footer: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          FilledButton.icon(
            key: const ValueKey('tracking-yes'),
            style: FilledButton.styleFrom(minimumSize: const Size(0, 80)),
            onPressed: () => Navigator.of(context).pop(true),
            icon: const Icon(Icons.my_location),
            label: const Text('Ligar rastreio'),
          ),
          const SizedBox(height: TaSpace.sm),
          OutlinedButton(
            key: const ValueKey('tracking-no'),
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 64)),
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Agora não'),
          ),
        ],
      ),
      children: [
        ExcludeSemantics(
          child: Container(
            padding: const EdgeInsets.symmetric(vertical: TaSpace.md),
            decoration: BoxDecoration(
              color: TaColors.skyBg,
              borderRadius: const BorderRadius.all(TaRadius.rLg),
            ),
            // Letra muito grande ou tela estreita: encolhe junto.
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Row(
                children: [
                  const SizedBox(width: TaSpace.md),
                  Icon(TaIcons.truck, size: 80, color: TaColors.sky),
                  const SizedBox(width: TaSpace.md),
                  Icon(Icons.more_horiz, size: 48, color: TaColors.sky),
                  const SizedBox(width: TaSpace.md),
                  Icon(TaIcons.barn, size: 80, color: TaColors.sky),
                  const SizedBox(width: TaSpace.md),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: TaSpace.md),
        Text(
          'Se o celular perguntar, toque em "Durante o uso do app".',
          style: t.titleMedium,
        ),
        const SizedBox(height: TaSpace.sm),
        Text(
          Services.of(context).tracker.engine == null
              ? 'Pode apagar a tela. Não feche o Soberano.'
              : 'Pode apagar a tela e sair do aplicativo. Não toque em '
                    '"Fechar tudo".',
          style: t.titleMedium,
        ),
      ],
    );
  }
}
