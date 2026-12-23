import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:traceagro_app/core/theme/brand_fonts.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('todas as letras e licenças da marca estão no aplicativo', () async {
    await loadBrandFonts();
    final names = await LicenseRegistry.licenses
        .expand((license) => license.packages)
        .toList();
    expect(names, containsAll(['Archivo', 'AtkinsonHyperlegibleNext']));
  });
}
