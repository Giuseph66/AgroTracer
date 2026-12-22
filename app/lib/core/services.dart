import 'dart:async';

import 'package:flutter/widgets.dart';

import '../data/api_client.dart';
import '../data/herd_repository.dart';
import 'auth/auth_session.dart';
import 'sync/outbox.dart';
import 'sync/sync_service.dart';
import 'ui_profile/ui_preferences.dart';
import 'voice/voice.dart';

/// Endereço da API.
///
/// O valor é resolvido em **tempo de compilação**: o que estiver aqui (ou no
/// `--dart-define`) fica gravado no binário, e nenhum arquivo de ambiente lido
/// depois muda isso. Por isso o default precisa ser o mesmo da API em
/// desenvolvimento — 4009, igual ao de `api/src/main.ts` e `config/dev.json`.
///
/// Para apontar para outro servidor (aparelho físico na rede da fazenda, por
/// exemplo), compile com:
///
/// ```
/// flutter run --dart-define-from-file=../config/dev.json
/// flutter run --dart-define=TRACEAGRO_API=http://192.168.0.10:4009
/// ```
const apiBaseUrl = String.fromEnvironment(
  'TRACEAGRO_API',
  defaultValue: 'http://localhost:4009',
);

/// Serviços de longa duração do app, criados uma vez e injetados na árvore.
class AppServices {
  /// [session] só é injetada em teste; o app usa a sessão contra [apiBaseUrl].
  AppServices({AuthSession? session, Voice? voice})
    : outbox = Outbox(),
      voice = voice ?? Voice(),
      auth = session ?? AuthSession(baseUrl: apiBaseUrl) {
    ui = UiPreferences(auth);
    api = ApiClient(
      baseUrl: apiBaseUrl,
      tokenProvider: () => auth.token,
      onUnauthorized: _handleUnauthorized,
    );
    herd = HerdRepository(
      api: api,
      propertyIdProvider: () => auth.identity.propertyId,
    );
    sync = SyncService(
      outbox: outbox,
      baseUrl: apiBaseUrl,
      tokenProvider: () => auth.token,
      onUnauthorized: _handleUnauthorized,
    );
  }

  final Outbox outbox;
  final AuthSession auth;
  final Voice voice;
  late final UiPreferences ui;
  late ApiClient api;
  late final HerdRepository herd;
  late SyncService sync;
  bool _operationalStarted = false;
  bool _endingSession = false;

  void start() {
    unawaited(_start());
  }

  Future<void> _start() async {
    await ui.init();
    await voice.init();
    await outbox.restore();
    await auth.restore();
    await auth.bootstrap();
    if (auth.isAuthenticated) await activate();
  }

  Future<void> activate() async {
    outbox.setIdentity(auth.identity);
    herd.resetSession();
    if (!_operationalStarted) {
      _operationalStarted = true;
      sync.start();
    }
    await herd.restoreCache();
    await herd.refresh();
  }

  Future<bool> login(String email, String password) async {
    final ok = await auth.login(email, password);
    if (ok) await activate();
    return ok;
  }

  /// Entrada por código numérico gerado no site (sem e-mail nem senha).
  Future<bool> pair(String code) async {
    final ok = await auth.pair(code);
    if (ok) await activate();
    return ok;
  }

  Future<void> logout() async {
    if (_endingSession) return;
    _endingSession = true;
    try {
      sync.stop();
      _operationalStarted = false;
      herd.resetSession();
      await auth.logout();
    } finally {
      _endingSession = false;
    }
  }

  void _handleUnauthorized() {
    if (auth.isAuthenticated && !_endingSession) unawaited(logout());
  }

  void dispose() {
    sync.dispose();
    herd.dispose();
    api.close();
    outbox.dispose();
    ui.dispose();
    voice.dispose();
    auth.dispose();
  }
}

class Services extends InheritedWidget {
  const Services({super.key, required this.services, required super.child});

  final AppServices services;

  static AppServices of(BuildContext context) {
    final found = context.dependOnInheritedWidgetOfExactType<Services>();
    assert(found != null, 'Services não encontrado acima deste widget');
    return found!.services;
  }

  @override
  bool updateShouldNotify(Services oldWidget) => services != oldWidget.services;
}
