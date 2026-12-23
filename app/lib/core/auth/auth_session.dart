import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';

import '../sync/event_envelope.dart';

enum AuthFeedbackKind {
  connection,
  credentials,
  twoStep,
  twoStepWrong,
  suspended,
  tooManyTries,
  blocked,
  service,
}

/// Por que a senha nova não foi aceita.
enum PasswordProblem {
  offline,
  wrongCurrent,
  samePassword,
  tooManyTries,
  suspended,
  ended,
  service,
}

/// Por que a mudança de nome ou telefone não foi aceita.
enum ProfileProblem { offline, suspended, ended, service }

/// Fazenda que a pessoa alcança (`GET /v1/properties`).
class Farm {
  const Farm({
    required this.id,
    required this.name,
    this.municipality = '',
    this.active = true,
  });

  factory Farm.fromJson(Map raw) => Farm(
    id: raw['id'] as String,
    name: (raw['name'] as String?) ?? '',
    municipality: (raw['municipality'] as String?) ?? '',
    active: raw['active'] != false,
  );

  final String id;
  final String name;
  final String municipality;
  final bool active;

  Map<String, Object?> toJson() => {
    'id': id,
    'name': name,
    'municipality': municipality,
    'active': active,
  };
}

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
  static const _blockedKey = 'traceagro.device.blocked';
  static const _device = MethodChannel('soberano/device');

  /// Recado de celular bloqueado; fica até alguém conseguir entrar.
  String? blockedNotice;

  /// A escolha é da pessoa, não do aparelho, e sobrevive a sair e entrar.
  String get _farmKey => 'traceagro.farm.${identity.actorId}';
  String get _farmsKey => 'traceagro.farms.${identity.actorId}';

  String? accessToken;
  EventIdentity identity = DevIdentity.defaultIdentity;
  String? email;

  /// Só algarismos, com DDD. Nulo = não informado ou ainda não conhecido.
  String? phone;
  List<String> roles = const [];
  List<String> permissions = const [];

  /// O que um papel próprio tirou, por área (`READ` ou `NONE`). API antiga não
  /// manda; sem a área vale o que o papel de base dá.
  Map<String, String> areas = const {};

  /// O que o plano do cliente não deixa usar (Doc 26): `VIEW` ou `HIDE` por
  /// parte. Vem à parte de [areas]: o plano só tira o que CRIA registro, nunca
  /// o que fecha o que está aberto.
  Map<String, String> planStates = const {};

  /// Modo da interface que quem administra fixou para a pessoa; nulo = ela
  /// escolhe. Só organiza a tela.
  String? uiMode;
  bool initialized = false;
  bool busy = false;
  String? error;
  AuthFeedbackKind? feedbackKind;
  Timer? _retryTimer;
  int _retryStreak = 0;

  /// Fazendas alcançadas, como o servidor listou da última vez.
  List<Farm> farms = const [];

  /// O cliente está suspenso na plataforma: a pessoa continua dentro e o que
  /// registrar fica no aparelho até liberarem.
  bool suspended = false;

  /// Entrou com a senha que o administrador criou: precisa criar a dele antes
  /// de seguir. Entrada por código não passa por aqui.
  bool mustChangePassword = false;

  /// A senha recebida, só na memória, para não pedir de novo a quem acabou de
  /// digitar. Nunca é gravada.
  String? _provisionalPassword;
  String? get provisionalPassword => _provisionalPassword;

  /// Entre o pedido e a resposta da troca o servidor já recusa o token antigo:
  /// um 401 nesse intervalo não é sessão vencida.
  bool _changingPassword = false;
  bool get changingPassword => _changingPassword;

  bool get requiresLogin => true;

  /// Uma sessão local persistida é válida até o próximo contato com a API
  /// dizer o contrário (expirada ou revogada) — nunca por checagem local de
  /// prazo, para não travar o operador em campo sem sinal.
  bool get isAuthenticated => accessToken != null;
  String? get token => accessToken;
  bool can(String permission) => permissions.contains(permission);
  bool canWrite(String area) => (areas[area] ?? 'WRITE') == 'WRITE';
  bool offers(String part) => !planStates.containsKey(part);
  bool shows(String part) => planStates[part] != 'HIDE';
  bool canAny(Iterable<String> wanted) => wanted.any(permissions.contains);
  bool hasAnyRole(Iterable<String> wanted) => wanted.any(roles.contains);

  /// Quem só dirige vê e avisa apenas das próprias viagens (`onlyDrives` da
  /// API): rebanho, piquetes e afins são recusados para ele.
  bool get onlyDrives =>
      roles.contains('TRAN') && roles.every((r) => r == 'TRAN' || r == 'PUBL');

  /// Cabeçalhos de toda chamada: quem é e em que fazenda está.
  Map<String, String> get headers => accessToken == null
      ? const {}
      : {
          'authorization': 'Bearer $accessToken',
          'x-property-id': identity.propertyId,
        };

  /// Perfis antigos podem estar persistidos sem a lista de permissões que foi
  /// acrescentada ao RBAC. Eles só liberam a entrada visual; a API continua
  /// autorizando cada operação administrativa no servidor.
  bool get canManageUsers =>
      can('users.manage') || roles.contains('ADMO') || roles.contains('ADMP');

  Future<void> restore() async {
    unawaited(_readHardwareId());
    try {
      final prefs = await SharedPreferences.getInstance();
      blockedNotice = prefs.getString(_blockedKey);
      accessToken = prefs.getString(_tokenKey);
      final raw = prefs.getString(_identityKey);
      if (raw != null) {
        final saved = jsonDecode(raw) as Map;
        _applyPrincipal(saved);
        suspended = saved['suspended'] == true;
        mustChangePassword = saved['mustChangePassword'] == true;
        farms = _readFarms(prefs);
      }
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
        var me = await _me(headers);
        if (me.statusCode == 403 && _codeOf(me.body) == 'ERR-AUTH-403') {
          // A fazenda guardada saiu do acesso: volta para a padrão.
          await _forgetFarm();
          me = await _me({'authorization': 'Bearer $accessToken'});
        }
        final principal = me.statusCode == 200
            ? (jsonDecode(me.body) as Map)['data'] as Map
            : const {};
        if (principal['deviceId'] != null) {
          suspended = false;
          _applyPrincipal(principal);
          // Só desliga: quem entrou por código recebe o mesmo sinal da API e
          // não pode ser barrado por ele.
          if (principal['mustChangePassword'] != true) {
            mustChangePassword = false;
          }
          await _persist();
          await _renew();
        } else if (me.statusCode == 200) {
          // Sessão de versão antiga, sem aparelho identificado: a API recusaria
          // todo registro dela. Entrar de novo identifica este celular; a fila
          // continua guardada.
          await logout(notify: false);
        } else if (me.statusCode == 403 &&
            _codeOf(me.body) == 'ERR-ORG-SUSPENDED') {
          // Cliente suspenso não é sessão vencida: fica dentro.
          suspended = true;
          await _persist();
        } else if (me.statusCode == 401 || me.statusCode == 403) {
          await _rememberBlock(me.body);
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

  Future<http.Response> _me(Map<String, String> headers) => _client
      .get(Uri.parse('$baseUrl/v1/auth/me'), headers: headers)
      .timeout(const Duration(seconds: 8));

  /// Recusa que vale para a conta inteira, não para a tela que perguntou.
  void noticeRefusal(http.Response response) {
    if (response.statusCode == 403 &&
        _codeOf(response.body) == 'ERR-ORG-SUSPENDED') {
      setSuspended(true);
    }
  }

  /// O administrador mudou o modo ou o plano com o aplicativo aberto: vale sem
  /// sair e entrar. API antiga não manda o campo, e aí nada muda.
  void followPrincipal(http.Response response) {
    try {
      final data = (jsonDecode(response.body) as Map)['data'];
      if (data is! Map || !data.containsKey('uiMode')) return;
      if (accessToken == null || data['actorId'] != identity.actorId) return;
      final mode = data['uiMode'] as String?;
      final plan = data.containsKey('plan') ? _planStates(data) : planStates;
      if (mode == uiMode && mapEquals(plan, planStates)) return;
      uiMode = mode;
      planStates = plan;
      unawaited(_persist());
      notifyListeners();
    } catch (_) {
      // Resposta que não se entende não mexe na tela.
    }
  }

  void setSuspended(bool value) {
    if (accessToken == null || suspended == value) return;
    suspended = value;
    unawaited(_persist());
    notifyListeners();
  }

  /// Baixa as fazendas da pessoa. Sem rede, vale a lista da última vez.
  Future<void> loadFarms() async {
    if (accessToken == null || onlyDrives) return;
    final actor = identity.actorId;
    try {
      // Sem `x-property-id`: fazenda revogada não pode derrubar a consulta
      // que descobre que ela foi revogada.
      final res = await _client
          .get(
            Uri.parse('$baseUrl/v1/properties'),
            headers: {'authorization': 'Bearer $accessToken'},
          )
          .timeout(const Duration(seconds: 8));
      noticeRefusal(res);
      if (res.statusCode != 200 || actor != identity.actorId) return;
      farms = [
        for (final raw in (jsonDecode(res.body) as Map)['data'] as List)
          Farm.fromJson(raw as Map),
      ];
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        _farmsKey,
        jsonEncode([for (final f in farms) f.toJson()]),
      );
      final current = farms.where((f) => f.id == identity.propertyId);
      if (farms.isNotEmpty && current.isEmpty) {
        await leaveFarm();
        return;
      }
      if (current.isNotEmpty && current.first.name != identity.propertyName) {
        identity = identity.inFarm(current.first.id, current.first.name);
        await _persist();
      }
      notifyListeners();
    } catch (_) {
      // Fica a lista guardada.
    }
  }

  /// Passa a trabalhar em [farm]. Vale na hora para o que for registrado; o
  /// que já está na fila continua na fazenda em que foi feito.
  Future<void> chooseFarm(Farm farm) async {
    identity = identity.inFarm(farm.id, farm.name);
    notifyListeners();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_farmKey, jsonEncode(farm.toJson()));
    await _persist();
  }

  /// O servidor não reconhece mais a fazenda em uso: volta para a padrão.
  Future<void> leaveFarm() async {
    final left = identity.propertyId;
    await _forgetFarm();
    try {
      final res = await _me({'authorization': 'Bearer $accessToken'});
      noticeRefusal(res);
      if (res.statusCode != 200) return;
      farms = [
        for (final f in farms)
          if (f.id != left) f,
      ];
      _applyPrincipal((jsonDecode(res.body) as Map)['data'] as Map);
      await _persist();
      notifyListeners();
    } catch (_) {
      // Sem rede: tenta de novo na próxima conferência.
    }
  }

  Future<void> _forgetFarm() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_farmKey);
  }

  /// Entrar abre a fazenda padrão: a escolha da pessoa volta por cima, se ela
  /// ainda alcançar aquela fazenda.
  Future<void> _applyFarmChoice(Map principal) async {
    final prefs = await SharedPreferences.getInstance();
    farms = _readFarms(prefs);
    final raw = prefs.getString(_farmKey);
    if (raw == null) return;
    final farm = Farm.fromJson(jsonDecode(raw) as Map);
    final allowed = principal['propertyIds'];
    if (allowed is List && !allowed.contains(farm.id)) {
      await prefs.remove(_farmKey);
      return;
    }
    identity = identity.inFarm(farm.id, farm.name);
  }

  List<Farm> _readFarms(SharedPreferences prefs) {
    final raw = prefs.getString(_farmsKey);
    if (raw == null) return const [];
    return [
      for (final farm in jsonDecode(raw) as List) Farm.fromJson(farm as Map),
    ];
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
        headers: headers,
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

  /// Número do telefone, o mesmo depois de reinstalar. Lido na abertura: a
  /// entrada não espera por ele. Fora do Android fica nulo.
  String? _hardwareId;

  Future<void> _readHardwareId() async {
    try {
      _hardwareId = await _device.invokeMethod<String>('hardwareId');
    } catch (_) {
      // Sem o número vale o da instalação.
    }
  }

  /// Guarda o recado se a recusa for de celular bloqueado.
  Future<void> _rememberBlock(String body) async {
    if (_codeOf(body) != 'ERR-DEV-001') return;
    String? contact;
    try {
      contact = (jsonDecode(body) as Map)['contact'] as String?;
    } catch (_) {
      // Sem recado da fazenda vale o texto padrão.
    }
    blockedNotice = _blockedText(contact);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_blockedKey, blockedNotice!);
  }

  static String _blockedText(String? contact) =>
      'Este celular foi bloqueado. '
      '${contact == null || contact.isEmpty ? 'Fale com quem cuida da fazenda.' : contact}';

  /// A sessão caiu no meio do uso: antes de sair, pergunta se foi bloqueio.
  Future<void> findOutBlock() async {
    if (accessToken == null) return;
    try {
      await _rememberBlock((await _me(headers)).body);
    } catch (_) {
      // Sem rede fica sem recado; a próxima entrada conta.
    }
  }

  Future<bool> login(String email, String password, {String? twoStepCode}) =>
      _enter('dev-login', {
        'email': email,
        'password': password,
        'twoStepCode': ?twoStepCode,
      });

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
              'hardwareId': ?_hardwareId,
              'model': defaultTargetPlatform.name,
            }),
          )
          .timeout(const Duration(seconds: 10));
      if (res.statusCode != 201 && res.statusCode != 200) {
        throw _AuthRequestException(res.statusCode, res.body);
      }
      final body = jsonDecode(res.body) as Map;
      accessToken = body['accessToken'] as String;
      final principal = body['principal'] as Map;
      suspended = false;
      _applyPrincipal(principal);
      mustChangePassword =
          route == 'dev-login' && principal['mustChangePassword'] == true;
      _provisionalPassword = mustChangePassword
          ? credentials['password'] as String?
          : null;
      await _applyFarmChoice(principal);
      await _persist();
      blockedNotice = null;
      await (await SharedPreferences.getInstance()).remove(_blockedKey);
      return true;
    } catch (err) {
      if (err is _AuthRequestException) await _rememberBlock(err.body);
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

  /// Troca a senha provisória pela da pessoa. A sessão antiga cai na hora, por
  /// isso o token novo é guardado antes de qualquer outra coisa.
  Future<PasswordProblem?> changePassword(String current, String next) async {
    _changingPassword = true;
    try {
      final res = await _client
          .post(
            Uri.parse('$baseUrl/v1/auth/password'),
            headers: {'content-type': 'application/json', ...headers},
            body: jsonEncode({'currentPassword': current, 'newPassword': next}),
          )
          .timeout(const Duration(seconds: 10));
      noticeRefusal(res);
      if (res.statusCode != 200) return _passwordProblem(res);
      final data = (jsonDecode(res.body) as Map)['data'] as Map;
      accessToken = data['accessToken'] as String;
      mustChangePassword = false;
      _provisionalPassword = null;
      await _persist();
      notifyListeners();
      return null;
    } catch (err) {
      return _friendlyFeedback(err).kind == AuthFeedbackKind.connection
          ? PasswordProblem.offline
          : PasswordProblem.service;
    } finally {
      _changingPassword = false;
    }
  }

  /// A conta tem senha para trocar? Sem resposta, [problem] diz por quê.
  Future<({bool? can, ProfileProblem? problem})> canChangePassword() async {
    try {
      final res = await _client
          .get(Uri.parse('$baseUrl/v1/auth/password'), headers: headers)
          .timeout(const Duration(seconds: 8));
      noticeRefusal(res);
      if (res.statusCode != 200) {
        return (can: null, problem: _profileProblem(res));
      }
      final data = (jsonDecode(res.body) as Map)['data'] as Map;
      return (can: data['canChange'] == true, problem: null);
    } catch (err) {
      return (can: null, problem: _unreachable(err));
    }
  }

  ProfileProblem _profileProblem(http.Response res) {
    if (res.statusCode == 401) return ProfileProblem.ended;
    if (_codeOf(res.body) == 'ERR-ORG-SUSPENDED') {
      return ProfileProblem.suspended;
    }
    return ProfileProblem.service;
  }

  ProfileProblem _unreachable(Object err) =>
      _friendlyFeedback(err).kind == AuthFeedbackKind.connection
      ? ProfileProblem.offline
      : ProfileProblem.service;

  /// Muda o nome ou o telefone da própria pessoa. Vale na API primeiro; a
  /// identidade guardada só muda depois do aceite.
  Future<ProfileProblem?> updateProfile({String? name, String? phone}) async {
    final actor = identity.actorId;
    try {
      final res = await _client
          .patch(
            Uri.parse('$baseUrl/v1/auth/me'),
            headers: {'content-type': 'application/json', ...headers},
            body: jsonEncode({'name': ?name, 'phone': ?phone}),
          )
          .timeout(const Duration(seconds: 10));
      noticeRefusal(res);
      if (res.statusCode != 200) return _profileProblem(res);
      if (actor != identity.actorId) return ProfileProblem.ended;
      if (name != null) identity = identity.named(name);
      if (phone != null) this.phone = phone;
      await _persist();
      notifyListeners();
      return null;
    } catch (err) {
      return _unreachable(err);
    }
  }

  PasswordProblem _passwordProblem(http.Response res) {
    if (res.statusCode == 401) return PasswordProblem.ended;
    if (res.statusCode == 429) return PasswordProblem.tooManyTries;
    if (_codeOf(res.body) == 'ERR-ORG-SUSPENDED') {
      return PasswordProblem.suspended;
    }
    if (res.statusCode == 400 && res.body.contains('atual não confere')) {
      return PasswordProblem.wrongCurrent;
    }
    if (res.statusCode == 400 && res.body.contains('diferente da atual')) {
      return PasswordProblem.samePassword;
    }
    return PasswordProblem.service;
  }

  Future<void> logout({bool notify = true}) async {
    accessToken = null;
    identity = DevIdentity.defaultIdentity;
    email = null;
    phone = null;
    roles = const [];
    permissions = const [];
    areas = const {};
    planStates = const {};
    uiMode = null;
    farms = const [];
    suspended = false;
    mustChangePassword = false;
    _provisionalPassword = null;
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
        'phone': phone,
        'roles': roles,
        'permissions': permissions,
        'areas': areas,
        'plan': {'states': planStates},
        'uiMode': uiMode,
        'suspended': suspended,
        'mustChangePassword': mustChangePassword,
      }),
    );
  }

  void _applyPrincipal(Map raw) {
    identity = _identityFrom(raw);
    email = raw['email'] as String?;
    phone = raw['phone'] as String?;
    roles = _stringList(raw['roles']);
    permissions = _stringList(raw['permissions']);
    uiMode = raw['uiMode'] as String?;
    areas = {
      if (raw['areas'] case final Map saved)
        for (final e in saved.entries) '${e.key}': '${e.value}',
    };
    planStates = _planStates(raw);
  }

  static Map<String, String> _planStates(Map raw) => {
    if (raw['plan'] case {'states': final Map states})
      for (final e in states.entries) '${e.key}': '${e.value}',
  };

  EventIdentity _identityFrom(Map raw) => EventIdentity(
    organizationId: raw['organizationId'] as String,
    actorId: raw['actorId'] as String,
    deviceId: raw['deviceId'] as String,
    propertyId: raw['propertyId'] as String,
    // A guardada na entrada fica velha quando o aplicativo é atualizado.
    appVersion: DevIdentity.appVersion,
    actorName: (raw['name'] as String?) ?? (raw['actorName'] as String?) ?? '',
    propertyName: (raw['propertyName'] as String?) ?? '',
  );

  List<String> _stringList(Object? value) => value is List
      ? value.whereType<String>().toList(growable: false)
      : const [];

  _AuthFeedback _friendlyFeedback(Object err) {
    if (err is _AuthRequestException) {
      final refusal = switch (_codeOf(err.body)) {
        'ERR-DEV-001' => _AuthFeedback(
          AuthFeedbackKind.blocked,
          blockedNotice ?? _blockedText(null),
        ),
        'ERR-AUTH-2STEP' => const _AuthFeedback(
          AuthFeedbackKind.twoStep,
          'Agora digite os 6 números do aplicativo de verificação.',
        ),
        'ERR-AUTH-2STEP-WRONG' => const _AuthFeedback(
          AuthFeedbackKind.twoStepWrong,
          'O código não confere. Use o número que aparece agora.',
        ),
        'ERR-ORG-SUSPENDED' => const _AuthFeedback(
          AuthFeedbackKind.suspended,
          'O acesso da fazenda está parado. Fale com quem cuida da fazenda.',
        ),
        'ERR-PLAN-PHONES' => const _AuthFeedback(
          AuthFeedbackKind.service,
          'A fazenda já usa todos os celulares do plano. Fale com quem cuida da fazenda.',
        ),
        final code? when code.startsWith('ERR-PLAN-') => const _AuthFeedback(
          AuthFeedbackKind.service,
          'O plano da fazenda não deixa entrar. Fale com quem cuida da fazenda.',
        ),
        _ => null,
      };
      if (refusal != null) return refusal;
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

  static String? _codeOf(String body) {
    try {
      return (jsonDecode(body) as Map)['code'] as String?;
    } catch (_) {
      return null;
    }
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
