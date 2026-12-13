package dev.terno.image

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF

/**
 * Plan 445: an image's pixels for measuring a website icon (plan 252's `classify` reads them). BitmapFactory decodes PNG,
 * JPEG, WebP and ICO. Drawn `contain` into size × size, transparent around it, returned as straight RGBA from the top row,
 * as a canvas's `getImageData` gives it on the desktop.
 */
object IconPixels {
  fun rgba(bytes: ByteArray, size: Int): ByteArray? {
    if (size <= 0 || size > 256) return null
    val image = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
    try {
      if (image.width <= 0 || image.height <= 0) return null
      val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      try {
        val scale = size.toFloat() / maxOf(image.width, image.height)
        val w = image.width * scale
        val h = image.height * scale
        Canvas(out).drawBitmap(image, null, RectF((size - w) / 2, (size - h) / 2, (size + w) / 2, (size + h) / 2), Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
        val colors = IntArray(size * size)
        // getPixels gives straight (unpremultiplied) ARGB
        out.getPixels(colors, 0, size, 0, 0, size, size)
        val rgba = ByteArray(size * size * 4)
        for (i in colors.indices) {
          val c = colors[i]
          rgba[i * 4] = (c shr 16 and 0xff).toByte()
          rgba[i * 4 + 1] = (c shr 8 and 0xff).toByte()
          rgba[i * 4 + 2] = (c and 0xff).toByte()
          rgba[i * 4 + 3] = (c ushr 24).toByte()
        }
        return rgba
      } finally {
        out.recycle()
      }
    } finally {
      image.recycle()
    }
  }
}
