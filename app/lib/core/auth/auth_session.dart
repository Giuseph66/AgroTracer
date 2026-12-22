import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';

import '../sync/event_envelope.dart';

enum AuthFeedbackKind { connection, credentials, tooManyTries, service }

/// Backoff do reteste automático de conectividade na tela de login (mesmo
/// padrão do SyncService): a base pode estar subindo ou o sinal pode
/// oscilar — o operador não deveria precisar tocar em "tentar novamente".
const _bootstrapRetryBackoff = [
  Duration(seconds: 3),
  Duration(seconds: 6),
  Duration(seconds: 12),
  Duration(seconds: 20),
  Duration(seconds: 30),
];

class AuthSession extends ChangeNotifier {
  AuthSession({required this.baseUrl, http.Client? client})
    : _client = client ?? http.Client();

  final String baseUrl;
  final http.Client _client;
  static const _tokenKey = 'traceagro.auth.token';
  static const _identityKey = 'traceagro.auth.identity';
  static const _installationKey = 'traceagro.device.installation';

  String? accessToken;
  EventIdentity identity = DevIdentity.defaultIdentity;
  String? email;
  List<String> roles = const [];
  List<String> permissions = const [];
  bool initialized = false;
  bool busy = false;
  String? error;
  AuthFeedbackKind? feedbackKind;
  Timer? _retryTimer;
  int _retryStreak = 0;

  bool get requiresLogin => true;

  /// Uma sessão local persistida é válida até o próximo contato com a API
  /// dizer o contrário (expirada ou revogada) — nunca por checagem local de
  /// prazo, para não travar o operador em campo sem sinal.
  bool get isAuthenticated => accessToken != null;
  String? get token => accessToken;
  bool can(String permission) => permissions.contains(permission);
  bool canAny(Iterable<String> wanted) => wanted.any(permissions.contains);
  bool hasAnyRole(Iterable<String> wanted) => wanted.any(roles.contains);

  /// Perfis antigos podem estar persistidos sem a lista de permissões que foi
  /// acrescentada ao RBAC. Eles só liberam a entrada visual; a API continua
  /// autorizando cada operação administrativa no servidor.
  bool get canManageUsers =>
      can('users.manage') || roles.contains('ADMO') || roles.contains('ADMP');

  Future<void> restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      accessToken = prefs.getString(_tokenKey);
      final raw = prefs.getString(_identityKey);
      if (raw != null) _applyPrincipal(jsonDecode(raw) as Map);
    } catch (_) {
      accessToken = null;
      identity = DevIdentity.defaultIdentity;
    }
  }

  Future<void> bootstrap() async {
    _retryTimer?.cancel();
    busy = true;
    error = null;
    feedbackKind = null;
    notifyListeners();
    try {
      final res = await _client
          .get(Uri.parse('$baseUrl/v1/auth/config'))
          .timeout(const Duration(seconds: 8));
      if (res.statusCode != 200) {
        throw _AuthRequestException(res.statusCode, res.body);
      }
      if (accessToken != null) {
        final me = await _client.get(
          Uri.parse('$baseUrl/v1/auth/me'),
          headers: {'authorization': 'Bearer $accessToken'},
        );
        final principal = me.statusCode == 200
            ? (jsonDecode(me.body) as Map)['data'] as Map
            : const {};
        if (principal['deviceId'] != null) {
          _applyPrincipal(principal);
          await _persist();
          await _renew();
        } else if (me.statusCode == 200) {
          // Sessão de versão antiga, sem aparelho identificado: a API recusaria
          // todo registro dela. Entrar de novo identifica este celular; a fila
          // continua guardada.
          await logout(notify: false);
        } else if (me.statusCode == 401 || me.statusCode == 403) {
          await logout(notify: false);
        } else {
          throw _AuthRequestException(me.statusCode, me.body);
        }
      }
      error = null;
      _retryStreak = 0;
    } catch (err) {
      // Sem uma sessão local não há identidade segura para operar offline.
      // Uma sessão já persistida continua válida até expirar/ser revogada no
      // próximo contato com a API.
      final feedback = _friendlyFeedback(err);
      error = feedback.message;
      feedbackKind = feedback.kind;
      // Sem sessão local pra usar offline, o operador fica preso na tela de
      // login: reteste sozinho em vez de depender de um toque manual — a
      // base pode só estar demorando a subir.
      if (feedback.kind == AuthFeedbackKind.connection && accessToken == null) {
        _scheduleRetry();
      }
    } finally {
      initialized = true;
      busy = false;
      notifyListeners();
    }
  }

  void _scheduleRetry() {
    final delay =
        _bootstrapRetryBackoff[_retryStreak.clamp(
          0,
          _bootstrapRetryBackoff.length - 1,
        )];
    _retryStreak++;
    _retryTimer = Timer(delay, () {
      if (!busy) unawaited(bootstrap());
    });
  }

  /// Renova o prazo da sessão com o app em uso: quem entrou por código não
  /// tem senha para digitar de novo quando ela vencer.
  Future<void> _renew() async {
    try {
      final res = await _client.post(
        Uri.parse('$baseUrl/v1/auth/refresh'),
        headers: {'authorization': 'Bearer $accessToken'},
      );
      if (res.statusCode != 200) return;
      accessToken = (jsonDecode(res.body) as Map)['accessToken'] as String;
      await _persist();
    } catch (_) {
      // A sessão atual continua valendo até o prazo dela.
    }
  }

  /// Número desta instalação: dá ao aparelho sequência própria na API, para
  /// dois celulares da mesma fazenda não disputarem a mesma fila (R27).
  Future<String> _installationId() async {
    final prefs = await SharedPreferences.getInstance();
    final stored = prefs.getString(_installationKey);
    if (stored != null) return stored;
    final created = const Uuid().v4();
    await prefs.setString(_installationKey, created);
    return created;
  }

  Future<bool> login(String email, String password) =>
      _enter('dev-login', {'email': email, 'password': password});

  Future<bool> pair(String code) => _enter('pair', {'code': code});

  Future<bool> _enter(String route, Map<String, Object?> credentials) async {
    _retryTimer?.cancel();
    busy = true;
    error = null;
    feedbackKind = null;
    notifyListeners();
    try {
      final res = await _client
          .post(
            Uri.parse('$baseUrl/v1/auth/$route'),
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({
              ...credentials,
              'installationId': await _installationId(),
              'model': defaultTargetPlatform.name,
            }),
          )
          .timeout(const Duration(seconds: 10));
      if (res.statusCode != 201 && res.statusCode != 200) {
        throw _AuthRequestException(res.statusCode, res.body);
      }
      final body = jsonDecode(res.body) as Map;
      accessToken = body['accessToken'] as String;
      _applyPrincipal(body['principal'] as Map);
      await _persist();
      return true;
    } catch (err) {
      final feedback = _friendlyFeedback(err);
      error = route == 'pair' && feedback.kind == AuthFeedbackKind.credentials
          ? 'Este código não confere ou já venceu. Peça um novo na fazenda.'
          : feedback.message;
      feedbackKind = feedback.kind;
      return false;
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  Future<void> logout({bool notify = true}) async {
    accessToken = null;
    identity = DevIdentity.defaultIdentity;
    email = null;
    roles = const [];
    permissions = const [];
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_tokenKey);
    await prefs.remove(_identityKey);
    if (notify) notifyListeners();
  }

  Future<void> _persist() async {
    final prefs = await SharedPreferences.getInstance();
    if (accessToken != null) await prefs.setString(_tokenKey, accessToken!);
    await prefs.setString(
      _identityKey,
      jsonEncode({
        'organizationId': identity.organizationId,
        'actorId': identity.actorId,
        'deviceId': identity.deviceId,
        'propertyId': identity.propertyId,
        'appVersion': identity.appVersion,
        'actorName': identity.actorName,
        'propertyName': identity.propertyName,
        'email': email,
        'roles': roles,
        'permissions': permissions,
      }),
    );
  }

  void _applyPrincipal(Map raw) {
    identity = _identityFrom(raw);
    email = raw['email'] as String?;
    roles = _stringList(raw['roles']);
    permissions = _stringList(raw['permissions']);
  }

  EventIdentity _identityFrom(Map raw) => EventIdentity(
    organizationId: raw['organizationId'] as String,
    actorId: raw['actorId'] as String,
    deviceId: raw['deviceId'] as String,
    propertyId: raw['propertyId'] as String,
    appVersion: (raw['appVersion'] as String?) ?? DevIdentity.appVersion,
    actorName: (raw['name'] as String?) ?? (raw['actorName'] as String?) ?? '',
    propertyName: (raw['propertyName'] as String?) ?? '',
  );

  List<String> _stringList(Object? value) => value is List
      ? value.whereType<String>().toList(growable: false)
      : const [];

  _AuthFeedback _friendlyFeedback(Object err) {
    if (err is _AuthRequestException) {
      return switch (err.status) {
        400 || 401 || 403 => const _AuthFeedback(
          AuthFeedbackKind.credentials,
          'E-mail ou senha não conferem. Revise os dados e tente de novo.',
        ),
        429 => const _AuthFeedback(
          AuthFeedbackKind.tooManyTries,
          'Foram muitas tentativas. Aguarde um instante antes de entrar.',
        ),
        >= 500 => const _AuthFeedback(
          AuthFeedbackKind.service,
          'A base de campo está indisponível agora. Tente novamente em alguns minutos.',
        ),
        _ => const _AuthFeedback(
          AuthFeedbackKind.service,
          'Não foi possível validar seu acesso agora. Tente novamente.',
        ),
      };
    }
    if (err is TimeoutException) {
      return const _AuthFeedback(
        AuthFeedbackKind.connection,
        'A base demorou para responder. Confira o sinal e tente novamente.',
      );
    }
    final details = err.toString().toLowerCase();
    if (details.contains('clientexception') ||
        details.contains('failed to fetch') ||
        details.contains('socketexception') ||
        details.contains('connection refused') ||
        details.contains('failed host lookup')) {
      return const _AuthFeedback(
        AuthFeedbackKind.connection,
        'Não foi possível alcançar a base de campo. Confira a conexão e tente novamente.',
      );
    }
    return const _AuthFeedback(
      AuthFeedbackKind.service,
      'Não foi possível concluir o acesso agora. Tente novamente.',
    );
  }

  @override
  void dispose() {
    _retryTimer?.cancel();
    _client.close();
    super.dispose();
  }
}

class _AuthRequestException implements Exception {
  const _AuthRequestException(this.status, this.body);

  final int status;
  final String body;
}

class _AuthFeedback {
  const _AuthFeedback(this.kind, this.message);

  final AuthFeedbackKind kind;
  final String message;
}
