import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';

// Regressão: a fonte dizia margem esquerda zero para quase todas as figuras, e
// o aparelho desenhava a vaca, a gota e a fêmea encostadas na esquerda.
void main() {
  test('cada figura da fonte diz a margem esquerda que ela tem', () {
    final data = ByteData.sublistView(
      File('assets/fonts/SoberanoIcons.ttf').readAsBytesSync(),
    );
    final tables = <String, int>{
      for (var i = 0; i < data.getUint16(4); i++)
        String.fromCharCodes([
          for (var c = 0; c < 4; c++) data.getUint8(12 + i * 16 + c),
        ]): data.getUint32(12 + i * 16 + 8),
    };
    final glyphs = data.getUint16(tables['maxp']! + 4);
    final longOffsets = data.getInt16(tables['head']! + 50) == 1;
    final full = data.getUint16(tables['hhea']! + 34);
    int offset(int glyph) => longOffsets
        ? data.getUint32(tables['loca']! + glyph * 4)
        : data.getUint16(tables['loca']! + glyph * 2) * 2;
    var drawn = 0;
    for (var glyph = 0; glyph < glyphs; glyph++) {
      if (offset(glyph) == offset(glyph + 1)) continue;
      drawn++;
      final margin = glyph < full
          ? data.getInt16(tables['hmtx']! + glyph * 4 + 2)
          : data.getInt16(tables['hmtx']! + full * 4 + (glyph - full) * 2);
      final left = data.getInt16(tables['glyf']! + offset(glyph) + 2);
      expect(margin, left, reason: 'figura $glyph');
    }
    expect(drawn, greaterThan(20));
  });
}
