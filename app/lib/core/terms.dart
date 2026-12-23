import 'package:shared_preferences/shared_preferences.dart';

import '../data/api_client.dart';

/// Versão do termo de uso; muda junto com o texto, aqui e no site.
const termsVersion = '2026-12-23.4';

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

/// O mesmo texto do site (`web/src/lib/terms.ts`), em partes.
const termsSections = <(String, List<String>)>[
  (
    'Termos de uso: O que é o Soberano',
    [
      'Um sistema para registrar e rastrear o gado, pelo celular no campo e pelo site.',
      'Quem usa é a fazenda e as pessoas que ela cadastra.',
    ],
  ),
  (
    'Termos de uso: A sua entrada é só sua',
    [
      'Não empreste código, senha nem o celular destravado.',
      'O que for registrado com a sua entrada fica no seu nome.',
      'Perdeu o celular ou desconfiou de algo, avise quem administra a fazenda.',
    ],
  ),
  (
    'Termos de uso: O que se espera de você',
    [
      'Registre só o que você viu ou fez.',
      'Não invente dado nem registre em nome de outra pessoa.',
      'Não tente entrar em conta de outra fazenda nem contornar um bloqueio.',
    ],
  ),
  (
    'Termos de uso: O que o sistema faz e o que não faz',
    [
      'Funciona sem internet e envia depois, quando o sinal volta.',
      'O que ainda não foi enviado só existe no celular: se ele se perder ou o aplicativo for apagado, o registro se perde.',
      'Não substitui a GTA, o SISBOV, o veterinário nem os órgãos oficiais.',
      'A comprovação em blockchain ainda está em simulação e não vale como prova oficial.',
    ],
  ),
  (
    'Termos de uso: Quando o acesso pode parar',
    [
      'Quem administra pode suspender uma pessoa ou bloquear um celular.',
      'O acesso da fazenda inteira pode ser suspenso.',
      'O plano da fazenda limita as funções e quantas pessoas usam celular.',
    ],
  ),
  (
    'Termos de uso: Mudança destes termos',
    [
      'Quando o texto muda, ele ganha uma nova versão e o sistema pede que você concorde de novo na entrada.',
    ],
  ),
  (
    'Privacidade: O que fica guardado do celular',
    [
      'O tipo do aparelho, um número desta instalação do aplicativo e um número do próprio telefone, que continua o mesmo se o aplicativo for reinstalado.',
      'A versão do aplicativo.',
      'Quando cada pessoa entrou, se foi com código ou com senha, e o último sinal.',
      'O endereço de rede (IP) por onde o celular falou com o sistema.',
      'No próprio celular ficam os registros ainda não enviados.',
    ],
  ),
  (
    'Privacidade: A posição do motorista',
    [
      'Só durante uma viagem, e só depois que o motorista permite no celular.',
      'Na viagem ligada, a posição segue mesmo com o aplicativo fechado. Um aviso fica na tela do celular, com o botão "Parar de mandar".',
      'A fazenda pode desligar o rastreio nos ajustes.',
      'Um aviso de viagem pode levar junto o lugar onde foi feito.',
    ],
  ),
  (
    'Privacidade: O que você registra',
    [
      'O que foi anotado sobre o gado, com o seu nome, o dia, a hora e o aparelho.',
      'Fotos, notas e documentos que forem anexados.',
      'A foto que você manda num aviso, sem os dados de onde foi tirada. Ela não se apaga sozinha, e quem pode abrir o aviso vê.',
      'Registro não se apaga. Erro se conserta com outro registro, e o antigo continua guardado.',
    ],
  ),
  (
    'Privacidade: Seu cadastro',
    [
      'Nome, telefone, e-mail, papel e fazendas em que trabalha.',
      'Do motorista, também a categoria e a validade da CNH e o RNTRC.',
      'O dia em que você concordou com estes termos.',
    ],
  ),
  (
    'Privacidade: Para que serve',
    [
      'Saber quem fez cada registro e provar a origem do gado.',
      'Bloquear um celular perdido e perceber entrada estranha.',
      'Acompanhar a viagem do gado.',
    ],
  ),
  (
    'Privacidade: Quem vê',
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
    'Privacidade: Por quanto tempo',
    [
      'Posição da viagem: apagada 90 dias depois que a viagem termina. O lugar que foi junto em um aviso some das telas no mesmo prazo, mas continua no registro original e na cópia de segurança.',
      'Endereço de rede do aparelho: apagado 90 dias depois do último uso.',
      'Registros, entradas, "Quem mexeu" (com o endereço de rede anotado ali), tentativas de celular bloqueado e cadastro: hoje não são apagados sozinhos.',
    ],
  ),
  (
    'Privacidade: Os seus direitos (LGPD)',
    [
      'Pela Lei Geral de Proteção de Dados (Lei 13.709/2018), você pode saber se há dado seu, ver, corrigir, pedir cópia, pedir para apagar o que não precisa ficar e saber com quem foi compartilhado.',
      'Fale com quem administra a sua fazenda. Nome e telefone são corrigidos em Pessoas, e a cópia dos dados é baixada em Ajustes, no site.',
      'Alguns registros precisam ficar guardados mesmo depois de um pedido, por serem a história do gado.',
    ],
  ),
  (
    'Privacidade: O que o aplicativo não usa',
    ['Não usa o microfone nem a sua lista de contatos. A câmera só abre quando você toca em "Tirar foto" num aviso.'],
  ),
  (
    'Segurança: Como a entrada é protegida',
    [
      'A senha é guardada embaralhada: ninguém consegue ler.',
      'O código de 8 números vale uma vez só e por 24 horas.',
      'Muitas tentativas erradas travam a entrada por 15 minutos.',
      'No site, dá para ligar a verificação em duas etapas, em Meu perfil.',
      'A entrada não vale para sempre: depois de um tempo é preciso entrar de novo.',
    ],
  ),
  (
    'Segurança: Celular bloqueado',
    [
      'O bloqueio derruba o acesso no próximo contato do celular com o sistema.',
      'Vale para o telefone, mesmo que o aplicativo seja reinstalado. Restaurar o telefone de fábrica troca o número dele.',
      'Quem tentar entrar por ele fica anotado, com o dia, a hora e o endereço de rede.',
    ],
  ),
  (
    'Segurança: Cada um no seu lugar',
    [
      'Uma fazenda não vê os dados de outra.',
      'O papel de cada pessoa limita o que ela vê e faz.',
      'Mudanças de acesso, de aparelho e de ajustes ficam em "Quem mexeu".',
    ],
  ),
];
