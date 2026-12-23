package com.neurelix.traceagro_app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.exifinterface.media.ExifInterface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PhotoShrinkTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun reducedUprightAndWithoutPosition() {
        val original = folder.newFile("original.jpg")
        original.outputStream().use {
            Bitmap.createBitmap(3000, 1500, Bitmap.Config.ARGB_8888)
                .compress(Bitmap.CompressFormat.JPEG, 90, it)
        }
        ExifInterface(original.path).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
            setAttribute(ExifInterface.TAG_GPS_LATITUDE, "17/1,52/1,0/1")
            setAttribute(ExifInterface.TAG_GPS_LATITUDE_REF, "S")
            saveAttributes()
        }

        val small = PhotoShrink.shrink(original, folder.newFolder("out"))

        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(small.path, size)
        assertEquals(640, size.outWidth)
        assertEquals(1280, size.outHeight)
        assertNull(ExifInterface(small.path).getAttribute(ExifInterface.TAG_GPS_LATITUDE))
    }
}
