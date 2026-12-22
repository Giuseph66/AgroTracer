import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../auth/login_widgets.dart';

/// Por que não dá para mudar agora, em palavra de curral. Estar sem internet é
/// uma coisa; a base não responder direito é outra (nada de "sem internet" por
/// palpite).
LoginFailure profileProblemWords(ProfileProblem problem) => switch (problem) {
  ProfileProblem.offline => const LoginFailure(
    Icons.wifi_off,
    'Sem internet. Para mudar, precisa de internet.',
  ),
  ProfileProblem.suspended => const LoginFailure(
    Icons.pause_circle_outline,
    'O acesso da fazenda está parado. Fale com quem cuida da fazenda.',
  ),
  ProfileProblem.ended => const LoginFailure(
    Icons.logout,
    'A entrada deste celular venceu. Saia e entre de novo.',
  ),
  ProfileProblem.service => const LoginFailure(
    Icons.hourglass_top,
    'Não deu agora. Tente daqui a pouco.',
  ),
};
