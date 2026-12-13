package dev.terno.image

import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Plan 445: a website icon's pixels ([IconPixels]), as JavaScript asks for them, off the JS thread. No logic of its own. */
class TernoImageModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TernoImage")

    AsyncFunction("pixels") { base64: String, size: Int ->
      val bytes = try { Base64.decode(base64, Base64.DEFAULT) } catch (_: IllegalArgumentException) { null }
      bytes?.let { IconPixels.rgba(it, size) }
    }
  }
}
