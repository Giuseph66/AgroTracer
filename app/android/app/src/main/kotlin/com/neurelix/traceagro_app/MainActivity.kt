package com.neurelix.traceagro_app

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.neurelix.traceagro_app.trip.TripChannel
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var noticeAnswer: MethodChannel.Result? = null
    private var camera: NoticeCamera? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        TripChannel(this, flutterEngine.dartExecutor.binaryMessenger)
        camera = NoticeCamera(this, flutterEngine.dartExecutor.binaryMessenger)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "soberano/notices")
            .setMethodCallHandler { call, result ->
                if (call.method == "ask") askForNotices(result) else result.notImplemented()
            }
        // Ligar e abrir o WhatsApp: só o discador e o endereço, sem permissão de chamada.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "soberano/links")
            .setMethodCallHandler { call, result ->
                if (call.method == "open") result.success(open(call.arguments as String))
                else result.notImplemented()
            }
        // Número do telefone, o mesmo depois de reinstalar: o bloqueio se apoia nele.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "soberano/device")
            .setMethodCallHandler { call, result ->
                if (call.method == "hardwareId") {
                    result.success(
                        Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID),
                    )
                } else {
                    result.notImplemented()
                }
            }
    }

    private fun open(address: String): Boolean = try {
        val uri = Uri.parse(address)
        val action = if (uri.scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW
        startActivity(Intent(action, uri))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }

    /** O aviso fixo do rastreio só aparece com esta permissão, do Android 13 em diante. */
    private fun askForNotices(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            result.success(true)
            return
        }
        noticeAnswer?.success(false)
        noticeAnswer = result
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTICE_REQUEST)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        if (requestCode == NOTICE_REQUEST) {
            noticeAnswer?.success(
                grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED,
            )
            noticeAnswer = null
            return
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (camera?.onResult(requestCode, resultCode) == true) return
        super.onActivityResult(requestCode, resultCode, data)
    }

    /** "Voltar" no Início guarda o app em vez de fechar: a pessoa volta onde estava. */
    override fun popSystemNavigator(): Boolean = moveTaskToBack(true)

    private companion object {
        const val NOTICE_REQUEST = 7301
    }
}
