import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../data/api_client.dart';
import '../data/herd_repository.dart';
import '../features/field/call_screen.dart' show contactsPrefix;
import '../features/notice/notice_talk_screen.dart' show talkPrefix;
import '../features/tasks/task_board.dart';
import 'announcements.dart';
import 'auth/auth_session.dart';
import 'sync/field_mail.dart';
import 'sync/outbox.dart';
import 'sync/sync_service.dart';
import 'field/device_links.dart';
import 'terms.dart';
import 'tracking/position_source.dart';
import 'tracking/trip_tracker.dart';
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
  /// [session], [client] e [positions] só são injetados em teste; o app usa a
  /// sessão contra [apiBaseUrl] e o GPS do aparelho.
  AppServices({
    AuthSession? session,
    Voice? voice,
    this.client,
    PositionSource positions = const DevicePositionSource(),
    this.locate = deviceLocate,
    this.openUri = deviceOpen,
    this.takePhoto = deviceTakePhoto,
  }) : outbox = Outbox(),
       voice = voice ?? Voice(),
       auth = session ?? AuthSession(baseUrl: apiBaseUrl) {
    ui = UiPreferences(auth);
    api = ApiClient(
      baseUrl: apiBaseUrl,
      tokenProvider: () => auth.token,
      onUnauthorized: _handleUnauthorized,
      propertyIdProvider: () => auth.identity.propertyId,
      onRefusal: auth.noticeRefusal,
      client: client,
    );
    herd = HerdRepository(
      api: api,
      propertyIdProvider: () => auth.identity.propertyId,
      actorIdProvider: () => auth.identity.actorId,
      enabled: () => !auth.onlyDrives,
    );
    sync = SyncService(
      outbox: outbox,
      baseUrl: apiBaseUrl,
      tokenProvider: () => auth.token,
      onUnauthorized: _handleUnauthorized,
      session: auth,
      mail: mail,
      client: client,
    );
    tracker = TripTracker(
      auth: auth,
      baseUrl: apiBaseUrl,
      source: positions,
      onUnauthorized: api.noticeUnauthorized,
      client: client,
    );
    tasks = TaskBoard(auth: auth, mail: mail, fetch: () => api.myTasks());
    auth.addListener(_followAuth);
  }

  final http.Client? client;

  final Outbox outbox;
  final FieldMail mail = FieldMail();

  /// Comunicado da plataforma, para o Início.
  late final announcements = Announcements(
    api: () => api,
    actorId: () => auth.identity.actorId,
    enabled: () =>
        auth.isAuthenticated && !auth.suspended && !auth.mustChangePassword,
  );

  /// Posição de agora, só quando a pessoa toca para mandar.
  final Future<Here> Function() locate;

  /// A câmera do celular, também só no toque.
  final Future<Shot> Function() takePhoto;

  /// Abre o telefone ou o WhatsApp do aparelho; falso se não deu.
  final Future<bool> Function(Uri uri) openUri;
  final AuthSession auth;
  final Voice voice;
  late final UiPreferences ui;
  late ApiClient api;
  late final HerdRepository herd;
  late SyncService sync;

  /// Tarefas da equipe, com a última lista guardada no aparelho.
  late final TaskBoard tasks;

  /// Rastreio da viagem do motorista. Parado até a pessoa ligar.
  late final TripTracker tracker;

  /// O código está sendo tentado pela porta do motorista. Fica aqui porque a
  /// tela de entrada já saiu quando a sessão começa.
  bool driverDoor = false;

  bool _operationalStarted = false;
  bool _endingSession = false;
  String? _farm;
  bool _wasSuspended = false;

  void start() {
    unawaited(_start());
  }

  Future<void> _start() async {
    // Leituras do aparelho que não dependem uma da outra vão juntas, para a
    // abertura do app não esperar em fila.
    await Future.wait([
      ui.init(),
      voice.init(),
      outbox.restore(),
      mail.restore(),
      auth.restore(),
    ]);
    await auth.bootstrap();
    await _enter();
  }

  /// Com a senha provisória ainda por trocar nada sai do aparelho: a troca
  /// derruba o token antigo, e um envio no caminho tiraria a pessoa da conta.
  /// A fila fica guardada e sobe depois.
  Future<void> _enter() async {
    if (auth.isAuthenticated && !auth.mustChangePassword) await activate();
  }

  Future<void> activate() async {
    _wasSuspended = auth.suspended;
    if (!_operationalStarted) {
      _operationalStarted = true;
      // A identidade vai antes: a fila começa a subir já em `start`.
      outbox.setIdentity(auth.identity);
      sync.addListener(_sendTerms);
      sync.start();
    }
    final opening = _openFarm();
    unawaited(auth.loadFarms());
    await opening;
  }

  bool _sendingTerms = false;

  /// O aceite do termo marcado sem internet sobe quando há rede, sem precisar
  /// abrir a tela de novo.
  Future<void> _sendTerms() async {
    if (_sendingTerms || !auth.isAuthenticated) return;
    if (sync.connectivity != ConnectivityState.online) return;
    _sendingTerms = true;
    try {
      await sendPendingTerms(api, auth.identity.actorId);
    } finally {
      _sendingTerms = false;
    }
  }

  /// O que se vê e o que se registrar daqui em diante é da fazenda em uso. O
  /// que já está na fila não muda.
  Future<void> _openFarm() async {
    _farm = auth.identity.propertyId;
    outbox.setIdentity(auth.identity);
    herd.resetSession();
    // Já vem junto: quem vai direto para o curral precisa da lista sem internet.
    if (tasksAccess.allows(auth)) unawaited(tasks.load());
    await herd.restoreCache();
    await herd.refresh();
  }

  void _followAuth() {
    if (!_operationalStarted || !auth.isAuthenticated) return;
    final released = _wasSuspended && !auth.suspended;
    _wasSuspended = auth.suspended;
    if (auth.identity.propertyId != _farm) {
      unawaited(_openFarm());
    } else if (released) {
      unawaited(herd.refresh());
      unawaited(auth.loadFarms());
    }
  }

  Future<bool> login(
    String email,
    String password, {
    String? twoStepCode,
  }) async {
    final ok = await auth.login(email, password, twoStepCode: twoStepCode);
    if (ok) await _enter();
    return ok;
  }

  Future<PasswordProblem?> changePassword(String current, String next) async {
    final problem = await auth.changePassword(current, next);
    if (problem == null) await activate();
    return problem;
  }

  Future<ProfileProblem?> updateProfile({String? name, String? phone}) async {
    final problem = await auth.updateProfile(name: name, phone: phone);
    if (problem == null) outbox.setIdentity(auth.identity);
    return problem;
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
      tasks.reset();
      await auth.logout();
      await _forgetContacts();
    } finally {
      _endingSession = false;
    }
  }

  /// Telefone de gente não fica no aparelho depois de sair.
  Future<void> _forgetContacts() async {
    final prefs = await SharedPreferences.getInstance();
    for (final key in prefs.getKeys().toList()) {
      if (key.startsWith(contactsPrefix) ||
          key.startsWith(talkPrefix) ||
          key.startsWith(tasksPrefix)) {
        await prefs.remove(key);
      }
    }
  }

  void _handleUnauthorized() {
    if (auth.changingPassword) return;
    if (!auth.isAuthenticated || _endingSession || _askingWhy) return;
    _askingWhy = true;
    unawaited(
      auth.findOutBlock().then((_) => logout()).whenComplete(() {
        _askingWhy = false;
      }),
    );
  }

  bool _askingWhy = false;

  void dispose() {
    auth.removeListener(_followAuth);
    tracker.dispose();
    sync.dispose();
    herd.dispose();
    api.close();
    outbox.dispose();
    tasks.dispose();
    mail.dispose();
    announcements.dispose();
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
