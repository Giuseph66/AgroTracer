import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';

/// Onde o aparelho está, ou o que a pessoa precisa saber para conseguir.
typedef Here = ({double? lat, double? lon, double? accuracyM, String? problem});

Here _no(String problem) =>
    (lat: null, lon: null, accuracyM: null, problem: problem);

/// Uma posição, na hora do toque. Nada fica observando.
Future<Here> deviceLocate() async {
  try {
    if (!await Geolocator.isLocationServiceEnabled()) {
      return _no('Ligue a localização do celular.');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      return _no('O celular não deixou ver o lugar.');
    }
    final at = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        timeLimit: Duration(seconds: 30),
      ),
    );
    return (
      lat: at.latitude,
      lon: at.longitude,
      accuracyM: at.accuracy,
      problem: null,
    );
  } catch (_) {
    return _no('Não consegui o lugar agora.');
  }
}

const _links = MethodChannel('soberano/links');

/// Entrega o endereço (`tel:`, WhatsApp) para o aparelho abrir.
Future<bool> deviceOpen(Uri uri) async {
  try {
    return await _links.invokeMethod<bool>('open', uri.toString()) ?? false;
  } catch (_) {
    return false;
  }
}
