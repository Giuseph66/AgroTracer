package com.neurelix.traceagro_app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.util.UUID

/**
 * Cópia em pé, com o lado maior em [MAX_SIDE] e sem metadado nenhum: o JPEG é
 * regravado dos pontos, então EXIF e posição não passam (P3).
 */
object PhotoShrink {
    const val MAX_SIDE = 1280
    private const val QUALITY = 80

    fun shrink(source: File, into: File): File {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(source.path, bounds)
        var sample = 1
        // Abre já menor, sem passar do tamanho final: poupa memória.
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_SIDE) sample *= 2
        val full = BitmapFactory.decodeFile(
            source.path,
            BitmapFactory.Options().apply { inSampleSize = sample },
        ) ?: error("sem imagem")

        val turn = Matrix()
        val scale = minOf(1f, MAX_SIDE.toFloat() / maxOf(full.width, full.height))
        turn.postScale(scale, scale)
        // Ao regravar, a orientação do EXIF se perde: vira os pontos antes.
        when (ExifInterface(source.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> turn.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> turn.postRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> turn.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                turn.postRotate(90f)
                turn.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_ROTATE_90 -> turn.postRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                turn.postRotate(270f)
                turn.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_ROTATE_270 -> turn.postRotate(270f)
        }
        val upright = Bitmap.createBitmap(full, 0, 0, full.width, full.height, turn, true)

        into.mkdirs()
        val target = File(into, "${UUID.randomUUID()}.jpg")
        target.outputStream().use { check(upright.compress(Bitmap.CompressFormat.JPEG, QUALITY, it)) }
        return target
    }
}
