import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

const _dir = 'assets/fonts/brand';

/// Família, arquivo, extensão, estilos e licença. A família é a que o
/// google_fonts deixa como reserva no estilo de texto.
const _fonts = [
  (
    'Archivo',
    'marca_archivo',
    'ttf',
    ['regular', 'medium', 'semibold', 'bold', 'extrabold', 'black'],
    'OFL-Archivo.txt',
  ),
  (
    'ArchivoBlack',
    'marca_archivoblack',
    'ttf',
    ['regular'],
    'OFL-ArchivoBlack.txt',
  ),
  (
    'SplineSansMono',
    'marca_splinesansmono',
    'ttf',
    ['regular', 'medium', 'semibold', 'bold'],
    'OFL-SplineSansMono.txt',
  ),
  (
    'AtkinsonHyperlegibleNext',
    'marca_atkinsonhyperlegiblenext',
    'otf',
    ['regular', 'medium', 'semibold', 'bold', 'extrabold'],
    'LICENSE-AtkinsonHyperlegibleNext.txt',
  ),
];

/// As letras da marca vêm dentro do aplicativo: sem internet, um celular novo
/// escreve igual. Só o `main` chama, e os testes seguem com a letra deles.
Future<void> loadBrandFonts() async {
  LicenseRegistry.addLicense(() async* {
    for (final (family, _, _, _, license) in _fonts) {
      yield LicenseEntryWithLineBreaks([
        family,
      ], await rootBundle.loadString('$_dir/$license'));
    }
  });
  await Future.wait([
    for (final (family, file, ext, styles, _) in _fonts)
      _load(family, [for (final style in styles) '$_dir/${file}_$style.$ext']),
  ]);
}

Future<void> _load(String family, List<String> assets) {
  final loader = FontLoader(family);
  for (final asset in assets) {
    loader.addFont(rootBundle.load(asset));
  }
  return loader.load();
}
