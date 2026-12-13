import UIKit

/**
 * Plan 437 §11: haptics through generators made once and kept, readied (`prepare`) as an interaction begins, as Apple
 * advises, so the feedback lands with the moment rather than after the Taptic Engine wakes. A readied engine that isn't
 * used goes idle by itself after a few seconds. Main thread only.
 */
@MainActor
final class FeedbackHaptics {
  static let shared = FeedbackHaptics()

  private var impacts: [UIImpactFeedbackGenerator.FeedbackStyle: UIImpactFeedbackGenerator] = [:]
  private lazy var selection = UISelectionFeedbackGenerator()
  private lazy var notification = UINotificationFeedbackGenerator()

  func prepare(_ kind: String) {
    if let style = Self.impactStyle(kind) {
      impact(style).prepare()
    } else if kind == "selection" {
      selection.prepare()
    } else if Self.notificationType(kind) != nil {
      notification.prepare()
    }
  }

  func fire(_ kind: String) {
    if let style = Self.impactStyle(kind) {
      impact(style).impactOccurred()
    } else if kind == "selection" {
      selection.selectionChanged()
    } else if let type = Self.notificationType(kind) {
      notification.notificationOccurred(type)
    }
  }

  private func impact(_ style: UIImpactFeedbackGenerator.FeedbackStyle) -> UIImpactFeedbackGenerator {
    if let made = impacts[style] { return made }
    let made = UIImpactFeedbackGenerator(style: style)
    impacts[style] = made
    return made
  }

  private static func impactStyle(_ kind: String) -> UIImpactFeedbackGenerator.FeedbackStyle? {
    switch kind {
    case "soft": return .soft
    case "light": return .light
    case "medium": return .medium
    case "rigid": return .rigid
    case "heavy": return .heavy
    default: return nil
    }
  }

  private static func notificationType(_ kind: String) -> UINotificationFeedbackGenerator.FeedbackType? {
    switch kind {
    case "success": return .success
    case "warning": return .warning
    case "error": return .error
    default: return nil
    }
  }
}
