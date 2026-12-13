import ExpoModulesCore

/// Plan 445: a website icon's pixels (IconPixels), as JavaScript asks for them, off the JS thread. No logic of its own.
public final class TernoImageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TernoImage")

    AsyncFunction("pixels") { (base64: String, size: Int) -> Data? in
      guard let data = Data(base64Encoded: base64) else { return nil }
      return IconPixels.rgba(data, size: size)
    }
  }
}
