import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:traceagro_app/core/auth/auth_session.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/ui_profile/ui_profile_scope.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/core/ui_profile/ui_style_host.dart';
import 'package:traceagro_app/core/voice/voice.dart';

/// Permissões que o catálogo da API (`policy.service.ts`) dá a cada papel.
const rolePermissions = <String, List<String>>{
  'OPER': ['field.operate'],
  'PROD': ['field.operate', 'health.apply', 'reports.export', 'users.read'],
  'TECN': ['field.operate', 'health.apply'],
  'VETE': ['health.private', 'health.apply', 'reports.export'],
  'CERT': ['certification.review', 'reports.export'],
  'TRAN': ['shipment.transport'],
  'FRIG': ['slaughter.operate', 'shipment.receive'],
  'AUDI': ['audit.read', 'reports.export'],
  'ADMO': ['users.read', 'users.manage', 'devices.manage', 'reports.export'],
  'ADMP': ['platform.manage', 'users.read', 'users.manage'],
  'PUBL': ['public.read'],
};

/// Sessão aberta como a API abriria para [roles]. [permissions] sobrescreve
/// o catálogo (ex.: lista vazia de sessão antiga, delegação extra).
Future<AuthSession> signedInSession(
  List<String> roles, {
  List<String>? permissions,
  Map<String, String>? areas,
  Map<String, String>? plan,
  String actorId = 'actor-1',
}) async {
  final session = AuthSession(
    baseUrl: 'https://base.traceagro.test',
    client: MockClient(
      (_) async => http.Response(
        jsonEncode({
          'accessToken': 'token-$actorId',
          'principal': {
            'organizationId': 'org-1',
            'actorId': actorId,
            'deviceId': 'device-1',
            'propertyId': 'property-1',
            'propertyName': 'Fazenda Teste',
            'name': 'João',
            'roles': roles,
            'areas': ?areas,
            if (plan != null) 'plan': {'states': plan},
            'permissions':
                permissions ??
                {for (final r in roles) ...?rolePermissions[r]}.toList(),
          },
        }),
        201,
      ),
    ),
  );
  await session.login('pessoa@fazenda.test', 'senha');
  return session;
}

/// Serviços do app com a sessão já aberta e o armazenamento de preferências
/// carregado — o estado do app logo depois do login.
///
/// [style] nulo deixa a pessoa sem escolha, como num aparelho novo.
Future<AppServices> signedInServices(
  List<String> roles, {
  List<String>? permissions,
  UiStyle? style = UiStyle.standard,
  RecordingVoice? voice,
}) async {
  final session = await signedInSession(roles, permissions: permissions);
  final services = AppServices(
    session: session,
    voice: Voice(engine: voice ?? RecordingVoice(), autoByDefault: true),
  );
  await services.ui.init();
  if (style != null) await services.ui.setStyle(style);
  services.outbox.setIdentity(session.identity);
  return services;
}

/// Voz de teste: guarda o que seria falado.
class RecordingVoice implements VoiceEngine {
  final spoken = <String>[];

  @override
  Future<void> speak(String text, {ValueChanged<String>? onPhrase}) async =>
      spoken.add(text);

  @override
  Future<void> stop() async {}
}

/// Rebanho como estaria no aparelho depois de baixado uma vez (cache local).
/// Os mapas seguem o formato de `_animalToCache` e vizinhos, em
/// `lib/data/herd_repository.dart`; só o que interessa ao teste é obrigatório.
Future<void> seedHerd(
  AppServices services, {
  List<Map<String, Object?>> animals = const [],
  List<Map<String, Object?>> paddocks = const [],
  List<Map<String, Object?>> vetProducts = const [],
  List<Map<String, Object?>> shipments = const [],
  List<Map<String, Object?>>? notices = const [],
}) async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.setString(
    'traceagro.herd-cache.v2.property-1',
    jsonEncode({
      'animals': animals,
      'paddocks': paddocks,
      'vetProducts': vetProducts,
      'shipments': shipments,
      'notices': notices,
    }),
  );
  await services.herd.restoreCache();
}

Map<String, Object?> testAnimal(
  String tag, {
  String? id,
  String rfid = '',
  String sex = 'F',
  double weight = 0,
  String status = 'active',
  String? paddockId,
}) => {
  'animalId': id ?? 'animal-$tag',
  'visualTagNumber': tag,
  'rfidCode': rfid,
  'sex': sex,
  'breed': 'NELORE',
  'ageMonths': 24,
  'lot': '',
  'status': status,
  'lastWeightKg': weight,
  'paddockId': paddockId,
};

Widget appWith(AppServices services, Widget home, {TextScaler? textScaler}) =>
    Services(
      services: services,
      child: UiProfileScope(
        preferences: services.ui,
        child: UiStyleHost(
          preferences: services.ui,
          builder: (context, theme) => MaterialApp(
            theme: theme,
            themeAnimationDuration: Duration.zero,
            builder: textScaler == null
                ? null
                : (context, child) => MediaQuery(
                    data: MediaQuery.of(
                      context,
                    ).copyWith(textScaler: textScaler),
                    child: child!,
                  ),
            home: home,
          ),
        ),
      ),
    );
