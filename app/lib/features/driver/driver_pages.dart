import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../core/theme/tokens.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../../core/widgets/ta_icons.dart';
import '../auth/login_widgets.dart';
import '../profile/profile_screen.dart';
import '../profile/profile_words.dart';
import '../shipment/shipment_data.dart';
import '../shipment/trip_status.dart';
import 'driver_data.dart';

final _day = DateFormat('dd/MM/yyyy');

String animalCountWords(int n) => n == 1 ? '1 animal' : '$n animais';

/// O que a pessoa passou para a fazenda. Só mostra: quem muda é a fazenda.
class DriverDataScreen extends StatelessWidget {
  const DriverDataScreen({super.key, required this.book});

  final DriverBook book;

  static String _phone(String raw) {
    final digits = raw.replaceAll(RegExp(r'\D'), '');
    return digits.length == 10 || digits.length == 11
        ? formatPhone(digits)
        : raw;
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: book,
    builder: (context, _) {
      final info = book.info;
      final until = info?.licenseValidUntil;
      final now = DateTime.now();
      // Vale até o fim do último dia.
      final days = until == null
          ? null
          : DateTime.utc(
              until.year,
              until.month,
              until.day,
            ).difference(DateTime.utc(now.year, now.month, now.day)).inDays;
      final license = switch (days) {
        null => null,
        < 0 => 'CNH vencida',
        0 => 'A CNH vence hoje',
        1 => 'A CNH vence amanhã',
        <= 30 => 'A CNH vence em $days dias',
        _ => null,
      };
      return GuidedPage(
        title: 'Meus dados',
        question: 'Seus dados',
        hint: 'Se algo estiver errado, fale com a fazenda.',
        speech: [
          'Seus dados',
          ?info?.name,
          ?license,
          'Se algo estiver errado, fale com a fazenda',
        ].join('. '),
        children: [
          ..._state(book, 'seus dados'),
          if (info != null) ...[
            if (license != null) ...[
              LoginNotice(icon: Icons.badge_outlined, message: license),
              const SizedBox(height: TaSpace.md),
            ],
            TaCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: TaSpace.md,
                children: [
                  KnownFact(
                    icon: Icons.person_outline,
                    label: 'Nome',
                    value: info.name ?? 'Não informado',
                  ),
                  KnownFact(
                    icon: Icons.phone,
                    label: 'Telefone',
                    value: info.phone == null
                        ? 'Não informado'
                        : _phone(info.phone!),
                  ),
                  KnownFact(
                    icon: Icons.badge_outlined,
                    label: 'CNH',
                    value: info.licenseCategory == null
                        ? 'Não informada'
                        : 'Categoria ${info.licenseCategory}',
                  ),
                  KnownFact(
                    icon: Icons.event_outlined,
                    label: 'CNH vale até',
                    value: until == null ? 'Não informado' : _day.format(until),
                  ),
                  KnownFact(
                    icon: TaIcons.truck,
                    label: 'Transportadora',
                    value: info.carrierName ?? 'Não informada',
                  ),
                  if (info.organizationName != null)
                    KnownFact(
                      icon: TaIcons.barn,
                      label: 'Trabalha com',
                      value: info.organizationName!,
                    ),
                ],
              ),
            ),
          ],
        ],
      );
    },
  );
}

/// As últimas viagens da pessoa, da mais nova para a mais antiga.
class DriverTripsScreen extends StatelessWidget {
  const DriverTripsScreen({super.key, required this.book});

  final DriverBook book;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: book,
    builder: (context, _) {
      final info = book.info;
      final trips = info?.trips ?? const <Trip>[];
      final total = info?.tripCount ?? trips.length;
      final hint = info == null || trips.isEmpty
          ? null
          : total > trips.length
          ? 'As últimas ${trips.length} de $total viagens.'
          : total == 1
          ? '1 viagem.'
          : '$total viagens.';
      return GuidedPage(
        title: 'Minhas viagens',
        question: 'Suas viagens',
        hint: hint,
        children: [
          ..._state(book, 'suas viagens'),
          if (info != null && trips.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: TaSpace.lg),
              child: Column(
                children: [
                  Icon(TaIcons.truck, size: 120, color: TaColors.inkSoft),
                  const SizedBox(height: TaSpace.md),
                  Text(
                    'Você ainda não fez viagem.',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ],
              ),
            ),
          for (final trip in trips) ...[
            _PastTrip(key: ValueKey('past-trip-${trip.id}'), trip: trip),
            const SizedBox(height: TaSpace.md),
          ],
        ],
      );
    },
  );
}

/// Buscando, sem internet ou com defeito: sempre dito, com o que se tem.
List<Widget> _state(DriverBook book, String what) {
  final known = book.info != null;
  final problem = book.problem;
  if (!known && book.loading) {
    return const [
      Padding(
        padding: EdgeInsets.all(TaSpace.lg),
        child: Center(child: CircularProgressIndicator()),
      ),
    ];
  }
  if (problem == null) return const [];
  return [
    LoginNotice(
      icon: Icons.cloud_off,
      alert: false,
      message: switch (problem) {
        DriverProblem.offline when known => 'Sem internet. É a última cópia.',
        DriverProblem.offline => 'Sem internet. Ainda não peguei $what.',
        _ when known => 'Não consegui atualizar. É a última cópia.',
        _ => 'Não consegui buscar $what.',
      },
    ),
    const SizedBox(height: TaSpace.md),
    OutlinedButton.icon(
      key: const ValueKey('driver-book-reload'),
      style: OutlinedButton.styleFrom(minimumSize: const Size(0, 72)),
      onPressed: book.loading ? null : book.load,
      icon: const Icon(Icons.refresh),
      label: const Text('Buscar de novo'),
    ),
    const SizedBox(height: TaSpace.md),
  ];
}

class _PastTrip extends StatelessWidget {
  const _PastTrip({super.key, required this.trip});

  final Trip trip;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final (icon, word, color, background) = tripStatus(trip.status);
    final left = trip.dispatchedAt?.toLocal();
    final arrived = trip.receivedAt?.toLocal();
    return MergeSemantics(
      child: TaCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: background,
                    borderRadius: const BorderRadius.all(TaRadius.rMd),
                  ),
                  child: Icon(icon, size: 36, color: color),
                ),
                const SizedBox(width: TaSpace.md),
                Expanded(
                  child: Text(
                    word,
                    style: t.titleLarge!.copyWith(color: color),
                  ),
                ),
              ],
            ),
            const SizedBox(height: TaSpace.sm),
            if (trip.destinationName != null)
              Text('Para ${trip.destinationName}', style: t.titleMedium),
            if (trip.originName != null)
              Text('De ${trip.originName}', style: t.bodyMedium),
            Text(animalCountWords(trip.animalCount), style: t.bodyMedium),
            if (left != null)
              Text(
                [
                  'Saiu ${dayFmt.format(left)}',
                  if (arrived != null) 'Chegou ${dayFmt.format(arrived)}',
                ].join(' · '),
                style: t.bodyMedium,
              ),
          ],
        ),
      ),
    );
  }
}
