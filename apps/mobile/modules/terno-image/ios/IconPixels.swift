import CoreGraphics
import Foundation
import ImageIO

/// Plan 445: an image's pixels for measuring a website icon (plan 252's `classify` reads them), with no Expo in it (so
/// the macOS harness runs it). ImageIO decodes PNG, JPEG, WebP and ICO; of several images (an ICO's sizes) the widest is
/// drawn. Drawn `contain` into size × size, transparent around it, returned as straight RGBA from the top row, as a
/// canvas's `getImageData` gives it on the desktop.
public enum IconPixels {
  public static func rgba(_ data: Data, size: Int) -> Data? {
    guard size > 0, size <= 256, let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
    let count = CGImageSourceGetCount(source)
    guard count > 0 else { return nil }
    var best = 0
    var bestWidth = -1
    for i in 0..<count {
      let props = CGImageSourceCopyPropertiesAtIndex(source, i, nil) as? [CFString: Any]
      let width = (props?[kCGImagePropertyPixelWidth] as? Int) ?? 0
      if width > bestWidth { best = i; bestWidth = width }
    }
    guard let image = CGImageSourceCreateImageAtIndex(source, best, nil), image.width > 0, image.height > 0 else { return nil }
    var bytes = [UInt8](repeating: 0, count: size * size * 4)
    let drawn: Bool = bytes.withUnsafeMutableBytes { buffer in
      guard let context = CGContext(data: buffer.baseAddress, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
      context.interpolationQuality = .high
      let scale = Double(size) / Double(max(image.width, image.height))
      let w = Double(image.width) * scale
      let h = Double(image.height) * scale
      context.draw(image, in: CGRect(x: (Double(size) - w) / 2, y: (Double(size) - h) / 2, width: w, height: h))
      return true
    }
    guard drawn else { return nil }
    // straight alpha, as the canvas reads it
    for i in stride(from: 0, to: bytes.count, by: 4) {
      let a = Int(bytes[i + 3])
      guard a > 0, a < 255 else { continue }
      for c in 0..<3 { bytes[i + c] = UInt8(min(255, (Int(bytes[i + c]) * 255 + a / 2) / a)) }
    }
    return Data(bytes)
  }
}
