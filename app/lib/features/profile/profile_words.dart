import 'package:flutter/widgets.dart' show StringCharacters;

/// O que cada papel faz, em palavra de curral. Os papéis são os do catálogo da
/// API (mesmos nomes de `web/src/lib/labels.ts`, ditos de forma mais simples).
const _roleWords = {
  'OPER': 'Cuida do gado no curral',
  'PROD': 'Cuida da fazenda',
  'TECN': 'Técnico da fazenda',
  'VETE': 'Veterinário',
  'CERT': 'Certificador',
  'TRAN': 'Motorista do gado',
  'FRIG': 'Trabalha no frigorífico',
  'AUDI': 'Auditor',
  'ADMO': 'Cuida das pessoas e dos celulares',
  'ADMP': 'Cuida da plataforma',
  'PUBL': 'Só consulta',
};

/// Uma linha por papel; "só consulta" não acrescenta nada a quem tem outro.
List<String> roleWords(List<String> roles) {
  final working = [
    for (final role in roles)
      if (role != 'PUBL' && _roleWords.containsKey(role)) _roleWords[role]!,
  ];
  if (working.isNotEmpty) return working;
  return [if (roles.contains('PUBL')) _roleWords['PUBL']!];
}

/// Primeira letra do primeiro e do último nome.
String initials(String name) {
  final words = name.trim().split(RegExp(r'\s+'))
    ..removeWhere((w) => w.isEmpty);
  if (words.isEmpty) return '?';
  final letters = words.length == 1
      ? words.first.characters.first
      : '${words.first.characters.first}${words.last.characters.first}';
  return letters.toUpperCase();
}

/// "64999991234" → "(64) 99999-1234"; número incompleto sai como der.
String formatPhone(String digits) {
  if (digits.length < 3) return digits;
  final area = digits.substring(0, 2);
  final rest = digits.substring(2);
  if (rest.length <= 4) return '($area) $rest';
  final cut = rest.length - 4;
  return '($area) ${rest.substring(0, cut)}-${rest.substring(cut)}';
}
