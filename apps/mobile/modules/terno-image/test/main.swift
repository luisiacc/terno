// Plan 445: drives IconPixels (ImageIO, which macOS runs too) for src/lib/icon-pixels-apple.test.ts. Arguments: image
// files. One line per file: its 48 × 48 pixels as hex, or "null".
import Foundation
for path in CommandLine.arguments.dropFirst() {
  let data = try! Data(contentsOf: URL(fileURLWithPath: path))
  if let px = IconPixels.rgba(data, size: 48) { print(px.map { String(format: "%02x", $0) }.joined()) } else { print("null") }
}
