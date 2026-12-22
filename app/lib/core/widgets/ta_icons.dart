import 'package:flutter/widgets.dart';

/// Desenhos do campo que o Material não tem: vaca, seringa, balança, cerca.
/// Quem não lê reconhece a figura, então ação de campo usa estes e não
/// símbolos de aplicativo. Fonte reduzida em `assets/fonts` (Apache-2.0).
abstract final class TaIcons {
  static const _family = 'SoberanoIcons';

  static const cow = IconData(0xF019A, fontFamily: _family);
  static const needle = IconData(0xF0391, fontFamily: _family);
  static const scale = IconData(0xF0472, fontFamily: _family);
  static const weightKg = IconData(0xF05A2, fontFamily: _family);
  static const fence = IconData(0xF179A, fontFamily: _family);
  static const gate = IconData(0xF0299, fontFamily: _family);
  static const barn = IconData(0xF0B5E, fontFamily: _family);
  static const grass = IconData(0xF1510, fontFamily: _family);
  static const calf = IconData(0xF0F39, fontFamily: _family);
  static const skull = IconData(0xF068C, fontFamily: _family);
  static const tag = IconData(0xF04F9, fontFamily: _family);
  static const male = IconData(0xF029D, fontFamily: _family);
  static const female = IconData(0xF029C, fontFamily: _family);
  static const truck = IconData(0xF053D, fontFamily: _family);
  static const water = IconData(0xF058C, fontFamily: _family);
  static const pill = IconData(0xF0402, fontFamily: _family);
  static const bottle = IconData(0xF112E, fontFamily: _family);
  static const medicine = IconData(0xF1B14, fontFamily: _family);
  static const spray = IconData(0xF0665, fontFamily: _family);
  static const bandage = IconData(0xF0DAF, fontFamily: _family);
  static const shovel = IconData(0xF0710, fontFamily: _family);
  static const sickness = IconData(0xF0ED5, fontFamily: _family);
  static const dog = IconData(0xF0A44, fontFamily: _family);
  /// Desenho próprio, somado à fonte: não existe cocho no conjunto original.
  static const trough = IconData(0xF8001, fontFamily: _family);
  static const snake = IconData(0xF150E, fontFamily: _family);
}
