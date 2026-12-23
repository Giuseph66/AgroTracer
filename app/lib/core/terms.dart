import 'package:shared_preferences/shared_preferences.dart';

import '../data/api_client.dart';

/// Versão do termo de uso; muda junto com o texto, aqui e no site.
const termsVersion = '2026-12-23';

/// Onde o aceite fica no aparelho, por pessoa: "versão|hora|enviado".
String termsKey(String actorId) => 'traceagro.terms.$actorId';

/// Manda o aceite que ficou guardado sem internet. Ninguém espera por isto:
/// sem rede continua guardado e vai na próxima vez.
Future<void> sendPendingTerms(ApiClient api, String actorId) async {
  final key = termsKey(actorId);
  final prefs = await SharedPreferences.getInstance();
  final saved = prefs.getString(key)?.split('|');
  if (saved == null || saved.length != 2 || saved.first != termsVersion) return;
  try {
    if (!await api.acceptTerms(termsVersion, DateTime.parse(saved[1]))) return;
    await prefs.setString(key, '${saved.join('|')}|sent');
  } catch (_) {
    // Sem rede: continua guardado.
  }
}
