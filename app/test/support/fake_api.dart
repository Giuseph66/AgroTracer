import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:traceagro_app/core/terms.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/tracking/position_source.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/voice/voice.dart';

import 'fake_positions.dart';
import 'test_session.dart';

/// A API de mentira, com as recusas da de verdade: fazenda fora do acesso,
/// cliente suspenso e sem internet. Uma só para a sessão e para as telas.
class FakeApi {
  FakeApi(this.roles, {this.farms = const ['A']});

  final List<String> roles;

  /// Fazendas da pessoa; a primeira é a padrão.
  List<String> farms;
  bool offline = false;

  /// Quem já aceitou os termos entra direto, sem a tela de boas-vindas.
  bool termsAccepted = true;
  bool suspended = false;

  /// Perfil da pessoa, como o banco guarda.
  String name = 'João';
  String? phone;

  /// Modo que o administrador fixou no site.
  String? uiMode;
  String? email;
  bool hasPassword = false;
  String password = 'senha-de-agora';
  String token = 'token';

  /// Segura a resposta de um `GET /auth/me` até completar.
  Completer<void>? holdMe;

  /// Senha trocada: o token deste aparelho deixa de valer (401).
  bool expired = false;

  /// Segura as respostas de `/animals` de uma fazenda até completar.
  Completer<void>? holdAnimals;
  String holdFarm = '';

  /// Viagens que `/shipments` devolve.
  List<Map<String, Object?>> shipments = [];

  /// O que `/announcements` devolve e o que já foi fechado.
  List<Map<String, Object?>> announcements = [];
  final dismissed = <String>[];

  /// Segura a resposta de `GET /announcements`, já montada, até completar.
  Completer<void>? holdAnnouncements;

  /// Avisos do campo em aberto que `/notices` devolve.
  List<Map<String, Object?>> notices = [];

  /// O que `/notices/mine` devolve: os avisos de quem entrou.
  List<Map<String, Object?>> myNotices = [];

  /// O que `/tasks/mine` devolve, e a resposta de quem marca feito.
  List<Map<String, Object?>> tasks = [];
  int doneStatus = 200;

  /// Segura `/tasks/mine` até completar.
  Completer<void>? holdTasks;

  /// Segura `/notices/mine` até completar, ou faz só ela falhar.
  Completer<void>? holdMine;
  bool failMine = false;

  /// Rotas novas: o corpo de `data` por fim de caminho. Fora daqui a API de
  /// mentira responde como a antiga (404).
  final objects = <String, Object?>{};
  static const _newRoutes = ['/settings', '/trough/today', '/driver/me'];

  /// Posições recebidas, por viagem.
  final positions = <String, List<Object?>>{};

  final requests = <http.Request>[];

  /// Eventos que o servidor aceitou.
  final received = <Map<String, Object?>>[];

  /// A resposta leva o pedido junto, como no cliente de verdade.
  late final client = MockClient((request) async {
    final response = await _handle(request);
    return http.Response.bytes(
      response.bodyBytes,
      response.statusCode,
      headers: response.headers,
      request: request,
    );
  });

  Iterable<String> get paths => requests.map((r) => r.url.path);

  static String farmId(String name) => 'farm-$name';

  Map<String, Object?> _principal(String farm) => {
    'organizationId': 'org-1',
    'actorId': 'actor-1',
    'deviceId': 'device-1',
    'propertyId': farmId(farm),
    'propertyName': 'Fazenda $farm',
    'propertyIds': null,
    'name': name,
    'phone': phone,
    'uiMode': uiMode,
    'email': email,
    'roles': roles,
    'permissions': {for (final r in roles) ...?rolePermissions[r]}.toList(),
  };

  http.Response _json(Object body, [int status = 200]) =>
      http.Response(jsonEncode(body), status);

  Future<http.Response> _handle(http.Request request) async {
    requests.add(request);
    if (offline) throw http.ClientException('Failed to fetch');
    final path = request.url.path;
    if (path == '/v1/me/terms' && request.method == 'GET') {
      return http.Response(
        jsonEncode({
          'data': termsAccepted ? {'version': termsVersion} : null,
        }),
        200,
      );
    }
    if (path == '/v1/announcements') {
      final data = [
        for (final one in announcements)
          if (!dismissed.contains(one['id'])) one,
      ];
      await holdAnnouncements?.future;
      return _json({'data': data});
    }
    if (path.startsWith('/v1/announcements/')) {
      dismissed.add(path.split('/')[3]);
      return _json({
        'data': {'dismissed': true},
      });
    }
    if (path.endsWith('/auth/config')) return _json({'mode': 'dev'});
    if (suspended) {
      return _json({'code': 'ERR-ORG-SUSPENDED', 'message': 'suspenso'}, 403);
    }
    final entering = path.endsWith('/pair') || path.endsWith('/dev-login');
    if (entering) {
      expired = false;
      return _json({
        'accessToken': token,
        'principal': _principal(farms.first),
      }, 201);
    }
    if (expired) return _json({'message': 'sessão encerrada'}, 401);
    final header = request.headers['x-property-id'];
    final farm = header == null
        ? farms.first
        : farms.where((f) => farmId(f) == header).firstOrNull;
    if (farm == null) {
      return _json({'code': 'ERR-AUTH-403', 'message': 'fora do acesso'}, 403);
    }
    if (path.endsWith('/auth/me')) {
      if (request.method == 'PATCH') {
        final body = jsonDecode(request.body) as Map;
        if (body['name'] case final String value) name = value;
        if (body['phone'] case final String value) phone = value;
        return _json({
          'data': {'changed': true},
        });
      }
      final old = request.headers['authorization'] != 'Bearer $token';
      if (holdMe case final hold?) {
        holdMe = null;
        final sent = request.headers['authorization'];
        await hold.future;
        if (sent != 'Bearer $token') {
          return _json({'message': 'sessão encerrada'}, 401);
        }
      }
      if (old) return _json({'message': 'sessão encerrada'}, 401);
      return _json({'data': _principal(farm)});
    }
    if (path.endsWith('/auth/password')) {
      if (request.method == 'GET') {
        return _json({
          'data': {'canChange': hasPassword},
        });
      }
      final body = jsonDecode(request.body) as Map;
      if (body['currentPassword'] != password) {
        return _json({'message': 'a senha atual não confere'}, 400);
      }
      password = body['newPassword'] as String;
      token = 'token-novo';
      return _json({
        'data': {'changed': true, 'accessToken': token},
      });
    }
    if (path.endsWith('/auth/refresh')) {
      return _json({'accessToken': token});
    }
    if (path.endsWith('/properties')) {
      return _json({
        'data': [
          // Para quem só dirige a API devolve a lista vazia.
          for (final f in roles.every((r) => r == 'TRAN') ? <String>[] : farms)
            {
              'id': farmId(f),
              'name': 'Fazenda $f',
              'municipality': 'Jataí',
              'active': true,
            },
        ],
      });
    }
    if (path.endsWith('/animals')) {
      if (farm == holdFarm) await holdAnimals?.future;
      return _json({
        'data': [
          {
            'animalId': 'animal-$farm',
            'visualTagNumber': '10$farm',
            'sex': 'F',
          },
        ],
      });
    }
    if (path.endsWith('/positions')) {
      final trip = request.url.pathSegments[2];
      final points = (jsonDecode(request.body) as Map)['points'] as List;
      (positions[trip] ??= []).addAll(points);
      return _json({
        'data': {'saved': points.length, 'tripOpen': true},
      }, 201);
    }
    if (path.endsWith('/shipments')) return _json({'data': shipments});
    if (path.endsWith('/tasks/mine')) {
      // O que o servidor sabia quando o pedido chegou.
      final answer = [...tasks];
      await holdTasks?.future;
      return _json({'data': answer});
    }
    if (path.contains('/tasks/') && path.endsWith('/done')) {
      if (doneStatus != 200) return _json({'code': 'ERR'}, doneStatus);
      final id = request.url.pathSegments[2];
      tasks = [
        for (final task in tasks)
          if (task['id'] != id) task,
      ];
      return _json({
        'data': {'id': id},
      });
    }
    if (path.endsWith('/notices/mine')) {
      await holdMine?.future;
      if (failMine) return _json({'error': 'x'}, 500);
      return _json({'data': myNotices});
    }
    if (path.endsWith('/notices')) return _json({'data': notices});
    if (path.endsWith('/sync-state')) return _json({'lastSequence': 0});
    if (path.endsWith('/sync/batches')) {
      final events = (jsonDecode(request.body)['events'] as List)
          .cast<Map<String, Object?>>();
      received.addAll(events);
      return _json({
        'results': [
          for (final e in events)
            {'eventId': e['eventId'], 'status': 'ACCEPTED'},
        ],
      }, 201);
    }
    for (final route in _newRoutes) {
      if (!path.endsWith(route)) continue;
      return objects.containsKey(route)
          ? _json({'data': objects[route]})
          : _json({'message': 'não existe'}, 404);
    }
    return _json({'data': <Object>[]});
  }
}

/// Serviços ligados a [api], já dentro e com a fila rodando, como no aparelho.
/// Feche com `services.sync.stop()` no fim de teste de tela.
Future<AppServices> appServices(
  FakeApi api, {
  UiStyle style = UiStyle.guided,
  RecordingVoice? voice,
  PositionSource? positions,
}) async {
  final services = AppServices(
    session: AuthSession(
      baseUrl: 'https://base.traceagro.test',
      client: api.client,
    ),
    voice: Voice(engine: voice ?? RecordingVoice(), autoByDefault: true),
    client: api.client,
    positions: positions ?? FakePositions(),
  );
  await services.ui.init();
  await services.login('pessoa@fazenda.test', 'senha');
  await services.ui.setStyle(style);
  return services;
}

/// Tela alta de celular, para a lista montar tudo o que os testes procuram.
void phone(WidgetTester tester, [Size size = const Size(412, 1400)]) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}
