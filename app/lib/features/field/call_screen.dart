import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/ui_profile/ui_access.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';

const _callerRoles = {'OPER', 'PROD', 'TECN', 'VETE', 'ADMO', 'ADMP'};

/// Quem pode ver o telefone de quem responde pela fazenda.
const callAccess = UiAccess(roles: _callerRoles);

/// Telefones guardados no aparelho, para ligar sem internet.
const contactsPrefix = 'traceagro.contacts.v1.';

/// Número com o país, para ligar e para o WhatsApp; nulo quando não dá para
/// saber. Mesma regra do site (`web/src/lib/notices.ts`).
String? phoneNumber(String? phone) {
  final digits = (phone ?? '')
      .replaceAll(RegExp(r'\D'), '')
      .replaceFirst(RegExp(r'^0+'), '');
  if (digits.length == 10 || digits.length == 11) return '55$digits';
  return (digits.length == 12 || digits.length == 13) && digits.startsWith('55')
      ? digits
      : null;
}

typedef _Contact = ({String name, String? phone});

/// "Chamar o responsável": liga ou abre o WhatsApp com o telefone cadastrado.
class CallScreen extends StatefulWidget {
  const CallScreen({super.key});

  @override
  State<CallScreen> createState() => _CallScreenState();
}

class _CallScreenState extends State<CallScreen> {
  List<_Contact>? _contacts;
  bool _loading = true;
  bool _started = false;
  String? _problem;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    unawaited(_load(Services.of(context)));
  }

  static List<_Contact> _parse(String raw) => [
    for (final c in (jsonDecode(raw) as List).whereType<Map>())
      (name: c['name'] as String, phone: c['phone'] as String?),
  ];

  Future<void> _load(AppServices services) async {
    final identity = services.auth.identity;
    final key = '$contactsPrefix${identity.actorId}.${identity.propertyId}';
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(key);
    if (saved != null && mounted) setState(() => _contacts = _parse(saved));
    try {
      final data = jsonEncode(await services.api.contacts());
      await prefs.setString(key, data);
      if (mounted) setState(() => _contacts = _parse(data));
    } catch (_) {
      // Sem internet fica o que estava guardado.
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _open(Uri uri) async {
    final opened = await Services.of(context).openUri(uri);
    if (!mounted) return;
    setState(
      () => _problem = opened
          ? null
          : 'Este aparelho não abriu. Anote o número e ligue.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final contacts = _contacts;
    final note = contacts == null
        ? (_loading
              ? 'Procurando o telefone.'
              : 'Sem internet e sem telefone guardado neste celular.')
        : contacts.isEmpty
        ? 'Ninguém responsável por esta fazenda está cadastrado.'
        : null;
    return GuidedPage(
      title: 'Chamar',
      question: 'Chamar o responsável',
      speech: [
        'Chamar o responsável',
        ?note,
        for (final c in contacts ?? const <_Contact>[])
          phoneNumber(c.phone) == null ? '${c.name}, sem telefone' : c.name,
      ].join('. '),
      children: [
        if (note != null) Text(note, style: t.titleLarge),
        for (final contact in contacts ?? const <_Contact>[])
          Padding(
            padding: const EdgeInsets.only(bottom: TaSpace.md),
            child: TaCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(contact.name, style: t.headlineMedium),
                  if (phoneNumber(contact.phone) case final number?) ...[
                    Text(
                      contact.phone!,
                      style: GoogleFonts.splineSansMono(
                        fontSize: 18,
                        color: TaColors.ink,
                      ),
                    ),
                    const SizedBox(height: TaSpace.sm),
                    FilledButton.icon(
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(0, 72),
                      ),
                      onPressed: () => _open(Uri.parse('tel:+$number')),
                      icon: const Icon(Icons.call),
                      label: const Text('Ligar'),
                    ),
                    const SizedBox(height: TaSpace.sm),
                    OutlinedButton.icon(
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 72),
                      ),
                      onPressed: () =>
                          _open(Uri.parse('https://wa.me/$number')),
                      icon: const Icon(Icons.chat),
                      label: const Text(
                        'Abrir WhatsApp',
                        textAlign: TextAlign.center,
                      ),
                    ),
                  ] else
                    Text('Sem telefone cadastrado.', style: t.titleMedium),
                ],
              ),
            ),
          ),
        if (_problem != null) Text(_problem!, style: t.titleMedium),
      ],
    );
  }
}
