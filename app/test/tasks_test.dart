import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:traceagro_app/core/services.dart';
import 'package:traceagro_app/core/sync/field_mail.dart';
import 'package:traceagro_app/core/ui_profile/ui_style.dart';
import 'package:traceagro_app/features/tasks/task_board.dart';
import 'package:traceagro_app/features/tasks/tasks_screen.dart';

import 'support/fake_api.dart';
import 'support/test_session.dart';

String _day(int offset) =>
    DateFormat('yyyy-MM-dd').format(DateTime.now().add(Duration(days: offset)));

Map<String, Object?> _task(
  String id,
  String title, {
  int due = 0,
  String? tag,
  String? paddock,
}) => {
  'id': id,
  'title': title,
  'dueOn': _day(due),
  'assigneeId': null,
  'animalId': tag == null ? null : 'animal-$tag',
  'visualTagNumber': tag,
  'paddockName': paddock,
};

FakeApi _api() => FakeApi(['OPER'])
  ..tasks = [
    _task('t1', 'Consertar a cerca', due: -1, paddock: 'Pasto do fundo'),
    _task('t2', 'Olhar a pata', tag: '5012'),
  ];

Iterable<String> _marks(FakeApi api) =>
    api.paths.where((p) => p.endsWith('/done'));

/// Os serviços com a lista já buscada. A entrada usa o relógio de verdade.
Future<AppServices> _ready(
  WidgetTester tester,
  FakeApi api, {
  UiStyle style = UiStyle.guided,
  RecordingVoice? voice,
}) async {
  final services = (await tester.runAsync(() async {
    final services = await appServices(api, style: style, voice: voice);
    services.sync.stop();
    await services.tasks.load();
    return services;
  }))!;
  addTearDown(services.sync.stop);
  return services;
}

Future<void> _open(
  WidgetTester tester,
  AppServices services, {
  TextScaler? textScaler,
}) async {
  await tester.pumpWidget(
    appWith(services, const TasksScreen(), textScaler: textScaler),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(UiStyle.standard.apply);

  test('recado guardado antes das tarefas continua sendo de aviso', () async {
    SharedPreferences.setMockInitialValues({
      'traceagro.field-mail.v1': jsonEncode([
        {
          'id': 'r1',
          'actorId': 'actor-1',
          'noticeId': 'n1',
          'path': 'replies',
          'body': {'id': 'r1', 'body': 'Já vou'},
          'createdAt': '2026-12-22T10:00:00Z',
        },
      ]),
    });
    final mail = FieldMail();
    await mail.restore();
    final item = mail.of('actor-1').single;
    expect(
      [item.resource, item.isReply, item.isTaskDone],
      ['notices', true, false],
    );
  });

  testWidgets('uma tarefa por vez, a atrasada primeiro, com figura', (
    tester,
  ) async {
    phone(tester);
    final voice = RecordingVoice();
    final services = await _ready(tester, _api(), voice: voice);
    await _open(tester, services);
    expect(find.text('Consertar a cerca'), findsOneWidget);
    expect(find.text('Olhar a pata'), findsNothing);
    expect(find.textContaining('Atrasada'), findsOneWidget);
    expect(find.text('Tarefa 1 de 2'), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('task-next')));
    expect(find.text('Olhar a pata'), findsOneWidget);
    expect(find.text('Brinco 5012'), findsOneWidget);
    expect(find.text('Para hoje'), findsOneWidget);
  });

  testWidgets('sem rede e sem lista não é o mesmo que nenhuma tarefa', (
    tester,
  ) async {
    phone(tester);
    final api = _api()..tasks = [];
    final services = (await tester.runAsync(() async {
      final services = await appServices(api);
      services.sync.stop();
      return services;
    }))!;
    // A carga de quem entrou já terminou; o aparelho volta a não saber.
    await tester.runAsync(() async {
      await services.tasks.load();
      final prefs = await SharedPreferences.getInstance();
      for (final key in prefs.getKeys().toList()) {
        if (key.startsWith(tasksPrefix)) await prefs.remove(key);
      }
    });
    services.tasks.reset();
    api.offline = true;
    await _open(tester, services);
    expect(
      find.text('Sem internet e sem lista guardada neste celular.'),
      findsOneWidget,
    );
    expect(find.text('Nenhuma tarefa agora.'), findsNothing);

    api.offline = false;
    api.holdTasks = Completer<void>();
    await tester.tap(find.text('Procurar de novo'));
    await tester.pump();
    expect(find.text('Procurando as tarefas.'), findsOneWidget);
    api.holdTasks!.complete();
    await tester.pumpAndSettle();
    expect(find.text('Nenhuma tarefa agora.'), findsOneWidget);
  });

  testWidgets('marcar feito sem internet: some, não volta e sobe uma vez', (
    tester,
  ) async {
    phone(tester);
    final api = _api();
    final services = await _ready(tester, api);
    api.offline = true;
    await _open(tester, services);
    expect(find.textContaining('última lista'), findsOneWidget);
    // Um toque sem querer não marca: pergunta antes e dá para desistir.
    await tap(tester, find.byKey(const ValueKey('task-done')));
    expect(services.mail.waiting('actor-1'), 0);
    await tap(tester, find.byKey(const ValueKey('task-not-yet')));
    expect(services.mail.waiting('actor-1'), 0);
    await tap(tester, find.byKey(const ValueKey('task-done')));
    // Lado a lado: empilhados, o "Sim" ficava cortado no pé da tela.
    final yes = find.byKey(const ValueKey('task-confirm'));
    expect(
      tester.getTopLeft(yes).dy,
      tester.getTopLeft(find.byKey(const ValueKey('task-not-yet'))).dy,
    );
    await tap(tester, yes);
    expect(find.text('Tarefa feita'), findsOneWidget);
    expect(services.mail.waiting('actor-1'), 1);

    // Fecha e abre de novo, ainda sem internet.
    final again = (await tester.runAsync(() async {
      api.offline = false;
      final again = await appServices(api);
      again.sync.stop();
      api.offline = true;
      await again.mail.restore();
      await again.tasks.load();
      return again;
    }))!;
    expect([for (final t in again.tasks.open!) t.id], ['t2']);
  });

  test(
    'reabrir com internet e buscar antes do envio não devolve a feita',
    () async {
      final api = _api();
      final services = await appServices(api);
      services.sync.stop();
      await services.tasks.load();
      api.offline = true;
      await services.tasks.markDone(services.tasks.open!.first);

      // O aparelho fecha; ao abrir, a lista chega antes de a marca subir.
      Future<AppServices> reopen() async {
        api.offline = false;
        final again = await appServices(api);
        again.sync.stop();
        await again.mail.restore();
        return again;
      }

      api.requests.clear();
      final again = await reopen();
      await again.tasks.load();
      await again.sync.sync();
      expect([for (final t in again.tasks.open!) t.id], ['t2']);
      expect(_marks(api), ['/v1/tasks/t1/done']);

      final third = await reopen();
      api.offline = true;
      await third.tasks.load();
      expect([for (final t in third.tasks.open!) t.id], ['t2']);
    },
  );

  test('a marca guardada vai uma vez, com a hora do toque', () async {
    final api = _api();
    final services = await appServices(api);
    services.sync.stop();
    await services.tasks.load();
    api.offline = true;
    final first = services.tasks.open!.first;
    await services.tasks.markDone(first);
    await services.tasks.markDone(first);
    await services.sync.sync();
    expect(services.mail.waiting('actor-1'), 1);

    api.offline = false;
    api.requests.clear();
    await services.sync.sync();
    await services.sync.sync();
    expect(_marks(api), ['/v1/tasks/t1/done']);
    final body =
        jsonDecode(api.requests.firstWhere((r) => r.method == 'POST').body)
            as Map;
    expect(body.keys, ['doneAt']);
    expect(services.mail.of('actor-1'), isEmpty);
    await services.tasks.load();
    expect([for (final t in services.tasks.open!) t.id], ['t2']);
  });

  test('lista pedida antes do envio não traz a tarefa de volta', () async {
    final api = _api();
    final services = await appServices(api);
    services.sync.stop();
    await services.tasks.load();
    api.holdTasks = Completer<void>();
    final loading = services.tasks.load();
    await services.tasks.markDone(services.tasks.open!.first);
    await services.sync.sync();
    api.holdTasks!.complete();
    await loading;
    expect([for (final t in services.tasks.open!) t.id], ['t2']);
  });

  testWidgets('recusada aparece, diz qual e se apaga', (tester) async {
    phone(tester);
    final api = _api()..doneStatus = 409;
    final services = await _ready(tester, api);
    await tester.runAsync(() async {
      await services.tasks.markDone(services.tasks.open!.first);
      await services.sync.sync();
    });
    api.tasks = [api.tasks.last];
    await _open(tester, services);
    expect(find.text('Não deu para marcar: Consertar a cerca'), findsOneWidget);
    expect(find.text('Ela foi cancelada.'), findsOneWidget);
    await tap(tester, find.text('Apagar este aviso'));
    expect(find.textContaining('Não deu para marcar'), findsNothing);
    expect(services.mail.of('actor-1'), isEmpty);
  });

  test('sair apaga a lista guardada; motorista nem pede', () async {
    final services = await appServices(_api());
    services.sync.stop();
    await services.tasks.load();
    final prefs = await SharedPreferences.getInstance();
    bool saved() => prefs.getKeys().any((k) => k.startsWith(tasksPrefix));
    expect(saved(), isTrue);
    await services.logout();
    expect(saved(), isFalse);

    final driver = FakeApi(['TRAN']);
    final other = await appServices(driver);
    other.sync.stop();
    expect(tasksAccess.allows(other.auth), isFalse);
    expect(driver.paths, isNot(contains('/v1/tasks/mine')));
  });

  for (final style in UiStyle.values) {
    testWidgets('cabe em 360×640 com letra grande (${style.name})', (
      tester,
    ) async {
      phone(tester, const Size(360, 640));
      final services = await _ready(tester, _api(), style: style);
      await _open(tester, services, textScaler: const TextScaler.linear(1.8));
      expect(tester.takeException(), isNull);
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('task-next')),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(tester.takeException(), isNull);
      expect(
        find.byWidgetPredicate(
          (w) =>
              w is Scrollable &&
              axisDirectionToAxis(w.axisDirection) == Axis.horizontal,
        ),
        findsNothing,
      );
    });
  }
}
