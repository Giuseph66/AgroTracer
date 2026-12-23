package com.neurelix.traceagro_app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.provider.MediaStore
import androidx.core.content.FileProvider
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.io.File
import kotlin.concurrent.thread

/** Só para o app de câmera gravar a foto no nosso cache. */
class PhotoProvider : FileProvider()

/**
 * Foto do aviso pela câmera do próprio Android: o app não declara CAMERA e não
 * pede permissão. O original (que pode levar a posição) fica no cache só até
 * virar a cópia reduzida.
 */
class NoticeCamera(private val activity: Activity, messenger: BinaryMessenger) {
    private var answer: MethodChannel.Result? = null
    private val original = File(activity.cacheDir, "capture/original.jpg")

    init {
        // Sobra de quando o Android fechou o app com a câmera aberta.
        original.delete()
        MethodChannel(messenger, "soberano/camera").setMethodCallHandler { call, result ->
            if (call.method == "take") take(result) else result.notImplemented()
        }
    }

    private fun take(result: MethodChannel.Result) {
        if (answer != null) {
            result.success(null)
            return
        }
        original.parentFile?.mkdirs()
        original.delete()
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.photos", original)
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uri)
        answer = result
        try {
            activity.startActivityForResult(intent, REQUEST)
        } catch (_: ActivityNotFoundException) {
            fail("no-camera")
        } catch (_: SecurityException) {
            fail("no-camera")
        }
    }

    private fun fail(code: String) {
        answer?.error(code, null, null)
        answer = null
    }

    /** Verdadeiro quando o resultado era da câmera. */
    fun onResult(requestCode: Int, resultCode: Int): Boolean {
        if (requestCode != REQUEST) return false
        val result = answer
        answer = null
        if (result == null || resultCode != Activity.RESULT_OK) {
            original.delete()
            result?.success(null)
            return true
        }
        // Abrir uma foto grande demora: fora da linha da tela.
        thread {
            val small = runCatching {
                PhotoShrink.shrink(original, File(activity.filesDir, "notice-photos"))
            }
            original.delete()
            activity.runOnUiThread {
                small.fold(
                    { result.success(it.absolutePath) },
                    { result.error("failed", null, null) },
                )
            }
        }
        return true
    }

    private companion object {
        const val REQUEST = 7302
    }
}
