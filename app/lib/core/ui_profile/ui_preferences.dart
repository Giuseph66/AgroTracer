import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../auth/auth_session.dart';
import 'letter_size.dart';
import 'ui_profile.dart';
import 'ui_profile_resolver.dart';
import 'ui_style.dart';

/// Preferências de interface de quem está usando o aparelho: perfil (quais
/// blocos e em que ordem) e estilo visual (cor e tamanho).
///
/// Gravadas por `actorId`, não por aparelho: o mesmo celular passa de mão em
/// mão no curral, e cada trabalhador encontra a tela como deixou. Acompanham
/// a sessão sozinhas — trocar de conta troca as preferências sem reiniciar.
class UiPreferences extends ChangeNotifier {
  UiPreferences(this._auth) {
    _auth.addListener(_followSession);
    _followSession();
  }

  static const storagePrefix = 'traceagro.ui.profile.';
  static String storageKey(String actorId) => '$storagePrefix$actorId';

  static const styleStoragePrefix = 'traceagro.ui.style.';
  static String styleStorageKey(String actorId) =>
      '$styleStoragePrefix$actorId';

  /// Estilo que estava na tela quando a última sessão terminou. Só serve à
  /// tela de entrada, que não sabe ainda quem vai usar: quem pegou o aparelho
  /// com letra grande não pode reencontrar a letra pequena ao sair e voltar.
  static const lastStyleKey = 'traceagro.ui.style.last';

  static String letterStorageKey(String actorId) =>
      'traceagro.ui.letter.$actorId';

  static String shortcutsStorageKey(String actorId) =>
      'traceagro.ui.shortcuts.$actorId';

  final AuthSession _auth;
  SharedPreferences? _prefs;
  String? _actorId;
  List<String> _roles = const [];
  String? _mode;
  UiProfile? _preference;
  UiStyle? _stylePreference;
  UiStyle? _lastStyle;
  LetterSize _letterSize = LetterSize.normal;
  Set<String> _shortcutsOff = const {};

  /// Atalhos que a pessoa desligou. Guardar os desligados faz quem nunca
  /// escolheu, e todo atalho novo, começar ligado.
  Set<String> get shortcutsOff => _shortcutsOff;

  Future<void> setShortcut(String id, bool on) async {
    final actor = _actorId;
    if (actor == null || on != _shortcutsOff.contains(id)) return;
    _shortcutsOff = on
        ? ({..._shortcutsOff}..remove(id))
        : {..._shortcutsOff, id};
    notifyListeners();
    final prefs = _prefs ??= await SharedPreferences.getInstance();
    await prefs.setStringList(
      shortcutsStorageKey(actor),
      _shortcutsOff.toList(),
    );
  }

  /// Sobe a cada troca confirmada de interface: o shell recomeça no Início.
  int get generation => _generation;
  int _generation = 0;

  void restart() {
    _generation++;
    notifyListeners();
  }

  /// Usuário cuja preferência está carregada; nulo sem sessão.
  String? get actorId => _actorId;

  /// Modos que a pessoa pode usar com os papéis que tem.
  Set<UiProfile> get allowed => allowedUiProfiles(_roles);

  UiProfile? _allowed(UiProfile? profile) =>
      allowed.contains(profile) ? profile : null;

  /// Fixado por quem administra; nulo = a pessoa escolhe.
  UiProfile? get locked => _allowed(UiProfile.fromStorage(_mode));

  /// Escolha manual; nulo = Automático. Escolha que o papel de hoje não
  /// comporta fica guardada, mas não vale.
  UiProfile? get preference => _allowed(_preference);
  bool get isAutomatic => preference == null;

  /// O que o modo Automático escolheria para os papéis atuais.
  UiProfile get automatic => defaultUiProfileFor(_roles);

  /// Perfil em uso: o que o administrador fixou, a escolha da pessoa ou, sem
  /// nenhum dos dois, o dos papéis.
  UiProfile get effective => locked ?? preference ?? automatic;

  /// Estilo escolhido por quem está na sessão; nulo = nunca escolheu.
  UiStyle? get stylePreference => _stylePreference;

  /// Quem nunca escolheu começa no Passo a passo: o app é para quem lê pouco,
  /// e o trabalho de escritório ficou no site (Doc 21 §2).
  static const defaultStyle = UiStyle.guided;

  /// Estilo em uso. Sem sessão, o da última pessoa (tela de entrada); com
  /// sessão e sem escolha, o inicial — a escolha de um não passa para outro.
  UiStyle get style => _actorId == null
      ? (_lastStyle ?? defaultStyle)
      : (_stylePreference ?? defaultStyle);

  LetterSize get letterSize => _letterSize;

  Future<void> setLetterSize(LetterSize size) async {
    final actor = _actorId;
    if (actor == null || size == _letterSize) return;
    _letterSize = size;
    notifyListeners();
    final prefs = _prefs ??= await SharedPreferences.getInstance();
    await prefs.setString(letterStorageKey(actor), size.name);
  }

  /// Abre o armazenamento antes da primeira tela, para a preferência já estar
  /// aplicada quando o shell aparece (sem piscar o perfil automático).
  Future<void> init() async {
    _prefs ??= await SharedPreferences.getInstance();
    final stored = _read(_actorId);
    final storedStyle = _readStyle(_actorId);
    final storedLetter = _readLetter(_actorId);
    final storedShortcuts = _readShortcuts(_actorId);
    final last = UiStyle.fromStorage(_prefs!.getString(lastStyleKey));
    if (stored != _preference ||
        storedStyle != _stylePreference ||
        storedLetter != _letterSize ||
        !setEquals(storedShortcuts, _shortcutsOff) ||
        last != _lastStyle) {
      _preference = stored;
      _stylePreference = storedStyle;
      _letterSize = storedLetter;
      _shortcutsOff = storedShortcuts;
      _lastStyle = last;
      notifyListeners();
    }
  }

  /// Vale na hora para o app inteiro e fica gravado para quem está na sessão.
  Future<void> setStyle(UiStyle style) async {
    final actor = _actorId;
    if (actor == null || style == _stylePreference) return;
    _stylePreference = style;
    _lastStyle = style;
    notifyListeners();
    final prefs = _prefs ??= await SharedPreferences.getInstance();
    await prefs.setString(styleStorageKey(actor), style.storageValue);
    await prefs.setString(lastStyleKey, style.storageValue);
  }

  /// [profile] nulo volta ao Automático e apaga a escolha gravada.
  Future<void> setPreference(UiProfile? profile) async {
    final actor = _actorId;
    if (actor == null || profile == _preference) return;
    if (profile != null && !allowed.contains(profile)) return;
    _preference = profile;
    notifyListeners();
    final prefs = _prefs ??= await SharedPreferences.getInstance();
    if (profile == null) {
      await prefs.remove(storageKey(actor));
    } else {
      await prefs.setString(storageKey(actor), profile.storageValue);
    }
  }

  void _followSession() {
    final authenticated = _auth.isAuthenticated;
    final actor = authenticated ? _auth.identity.actorId : null;
    final roles = authenticated ? _auth.roles : const <String>[];
    final mode = authenticated ? _auth.uiMode : null;
    final actorChanged = actor != _actorId;
    // AuthSession avisa também em mudanças de "ocupado"/erro; só reconstrói a
    // árvore quando quem usa ou os papéis mudaram de fato.
    if (!actorChanged && listEquals(roles, _roles) && mode == _mode) return;
    _mode = mode;
    _actorId = actor;
    _roles = roles;
    if (actorChanged) {
      _preference = _read(actor);
      _stylePreference = _readStyle(actor);
      _letterSize = _readLetter(actor);
      _shortcutsOff = _readShortcuts(actor);
      if (actor != null) _rememberLastStyle(style);
    }
    notifyListeners();
  }

  void _rememberLastStyle(UiStyle value) {
    if (_lastStyle == value) return;
    _lastStyle = value;
    _prefs?.setString(lastStyleKey, value.storageValue);
  }

  UiStyle? _readStyle(String? actor) => actor == null
      ? null
      : UiStyle.fromStorage(_prefs?.getString(styleStorageKey(actor)));

  Set<String> _readShortcuts(String? actor) => actor == null
      ? const {}
      : {...?_prefs?.getStringList(shortcutsStorageKey(actor))};

  LetterSize _readLetter(String? actor) =>
      LetterSize.fromStorage(
        actor == null ? null : _prefs?.getString(letterStorageKey(actor)),
      ) ??
      LetterSize.normal;

  UiProfile? _read(String? actor) => actor == null
      ? null
      : UiProfile.fromStorage(_prefs?.getString(storageKey(actor)));

  @override
  void dispose() {
    _auth.removeListener(_followSession);
    super.dispose();
  }
}
