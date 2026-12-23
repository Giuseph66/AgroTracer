import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';

/// Mesma versão e mesmas frases de `web/src/pages/privacy.tsx`: mudou a coleta
/// ou o prazo, muda nos dois e no Doc 13. O texto está dentro do aplicativo
/// para abrir sem internet.
const termsVersion = '2026-12-23';

const _sections = <(String, List<String>)>[
  (
    'O que fica guardado do celular',
    [
      'O tipo do aparelho e um número desta instalação do aplicativo.',
      'A versão do aplicativo.',
      'Quando cada pessoa entrou, se foi com código ou com senha, e o último sinal.',
      'O endereço de rede (IP) por onde o celular falou com o sistema.',
      'No próprio celular ficam os registros ainda não enviados.',
    ],
  ),
  (
    'A posição do motorista',
    [
      'Só durante uma viagem, e só depois que o motorista permite no celular.',
      'A fazenda pode desligar o rastreio nos ajustes.',
      'Um aviso de viagem pode levar junto o lugar onde foi feito.',
    ],
  ),
  (
    'O que você registra',
    [
      'O que foi anotado sobre o gado, com o seu nome, o dia, a hora e o aparelho.',
      'Fotos, notas e documentos que forem anexados.',
      'Registro não se apaga. Erro se conserta com outro registro, e o antigo continua guardado.',
    ],
  ),
  (
    'Seu cadastro',
    [
      'Nome, telefone, e-mail, papel e fazendas em que trabalha.',
      'Do motorista, também a categoria e a validade da CNH e o RNTRC.',
      'A senha é guardada embaralhada: ninguém consegue ler.',
    ],
  ),
  (
    'Para que serve',
    [
      'Saber quem fez cada registro e provar a origem do gado.',
      'Bloquear um celular perdido e perceber entrada estranha.',
      'Acompanhar a viagem do gado.',
    ],
  ),
  (
    'Quem vê',
    [
      'As pessoas da sua fazenda, cada uma até onde o papel dela deixa.',
      'O endereço de rede, só quem administra a conta.',
      'A posição, quem é da fazenda de onde o gado saiu e o próprio motorista.',
      'O suporte do sistema, só quando a fazenda permite. Ele não vê o endereço de rede.',
      'A comprovação em blockchain guarda só um código do registro, sem nome, telefone ou posição.',
      'Os mapas vêm do OpenStreetMap e da Esri. Ao abrir um mapa, eles recebem o seu endereço de rede e a região olhada.',
      'O aplicativo pode baixar as letras da tela do Google.',
    ],
  ),
  (
    'Por quanto tempo',
    [
      'Posição da viagem: apagada 90 dias depois que a viagem termina.',
      'Endereço de rede: apagado 90 dias depois do último uso.',
      'Registros, entradas, "Quem mexeu" e cadastro: hoje não são apagados sozinhos.',
    ],
  ),
  (
    'O que o aplicativo não usa',
    [
      'Não usa o microfone, a câmera nem a sua lista de contatos.',
    ],
  ),
  (
    'Para corrigir, pedir cópia ou pedir para apagar',
    [
      'Fale com quem administra a sua fazenda.',
      'Quem administra corrige o nome e o telefone e baixa a cópia dos dados pelo site.',
      'Alguns registros precisam ficar guardados mesmo depois de um pedido, por serem a história do gado.',
    ],
  ),
];

const _intro =
    'O celular e o que você faz no sistema ficam registrados.';

class PrivacyScreen extends StatefulWidget {
  const PrivacyScreen({super.key});

  @override
  State<PrivacyScreen> createState() => _PrivacyScreenState();
}

class _PrivacyScreenState extends State<PrivacyScreen> {
  /// Hora do toque, guardada no aparelho; nula enquanto ninguém marcou.
  DateTime? _acceptedAt;
  bool _loaded = false;

  String get _key =>
      'traceagro.terms.${Services.of(context).auth.identity.actorId}';

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_loaded) {
      _loaded = true;
      unawaited(_load());
    }
  }

  Future<void> _load() async {
    final key = _key;
    final prefs = await SharedPreferences.getInstance();
    // "versão|hora|enviado"
    final saved = prefs.getString(key)?.split('|');
    if (saved == null || saved.first != termsVersion || !mounted) return;
    setState(() => _acceptedAt = DateTime.parse(saved[1]));
    if (saved.length < 3) await _send(key, _acceptedAt!);
  }

  Future<void> _accept() async {
    final key = _key;
    final now = DateTime.now();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key, '$termsVersion|${now.toIso8601String()}');
    if (!mounted) return;
    setState(() => _acceptedAt = now);
    await _send(key, now);
  }

  /// Sem internet fica guardado e vai na próxima vez que esta tela abrir.
  /// Ninguém espera por isto.
  Future<void> _send(String key, DateTime at) async {
    try {
      if (!await Services.of(context).api.acceptTerms(termsVersion, at)) return;
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(key, '$termsVersion|${at.toIso8601String()}|sent');
    } catch (_) {
      // Sem rede: continua guardado no aparelho.
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return GuidedPage(
      title: 'Meus dados',
      question: 'O que fica guardado',
      hint: _intro,
      speech: '$_intro Toque no alto-falante de cada parte para ouvir.',
      children: [
        for (final (title, lines) in _sections) ...[
          TaCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(child: Text(title, style: t.titleLarge)),
                    ListenButton('$title. ${lines.join(' ')}', onDark: false),
                  ],
                ),
                for (final line in lines) ...[
                  const SizedBox(height: TaSpace.sm),
                  Text(line, style: t.bodyLarge),
                ],
              ],
            ),
          ),
          const SizedBox(height: TaSpace.md),
        ],
        Text(
          'Versão de 23/12/2026. Este texto ainda vai passar pela revisão de um advogado.',
          style: t.bodySmall,
        ),
        const SizedBox(height: TaSpace.md),
        if (_acceptedAt == null)
          FilledButton(
            key: const ValueKey('terms-accept'),
            style: FilledButton.styleFrom(
              minimumSize: Size.fromHeight(TaMetrics.tap),
            ),
            onPressed: _accept,
            child: const Text('Li e entendi'),
          )
        else
          Text('Você já marcou que leu.', style: t.titleMedium),
      ],
    );
  }
}
