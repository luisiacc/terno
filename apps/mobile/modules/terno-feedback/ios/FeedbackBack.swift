import UIKit

/**
 * Plan 437 §12: going back felt and heard as it starts, not when the page has gone (the owner, 2026-12-13: at the end it
 * comes after the animation and feels late). The router hears of a native pop only once it's over, so JS asks here as
 * the stack starts taking the screen away, and UIKit's own transition says what it is: a pop under way (the back button,
 * its long-press menu, a tab tapped again) is felt and heard now; an edge swipe when it's let go and goes on (UIKit's
 * moment of commitment), never when it's let go and springs back; anything else (a push, a tab switch, a sheet) is left
 * to JS, which waits for the page to go as before. Each pop is taken once, however many asks reach it.
 */
@MainActor
enum FeedbackBack {
  /** each pop taken, with what it feels and plays (weakly by its coordinator: it goes with its transition) */
  private static let taken = NSMapTable<AnyObject, Claim>.weakToStrongObjects()

  /** what a pop feels and plays, and whether it has yet */
  @MainActor private final class Claim {
    var haptic: String?
    var sound: String?
    var volume: Float = 1
    /** the sounds' stops when it was asked: a stop between holds (Codex's code review of §12, 4) */
    let since = FeedbackSounds.shared.current()
    var fired = false

    func fire(haptic: String?, sound: String?) {
      guard UIApplication.shared.applicationState == .active else { return }
      if let haptic { FeedbackHaptics.shared.fire(haptic) }
      if let sound { FeedbackSounds.shared.play(sound, volume: volume, since: since) }
    }
  }

  /**
   * `now`, `swipe` (when it's let go), `cancelled` (a swipe already let go and back), `taken` (an earlier ask has this
   * pop, and now this one's haptic and sound too), or `none` (no pop under way)
   */
  static func start(sound: String?, volume: Float, haptic: String?) -> String {
    guard let coordinator = popping() else { return "none" }
    // a late ask (a swipe sprung back, then Back tapped) reaches the same pop: each is felt and heard once, and what the
    // earlier ask didn't have (its page still loading: no sound) comes with the later (Codex's code reviews of §12, 1; 4)
    if let claim = taken.object(forKey: coordinator) {
      let haptic = claim.haptic == nil ? haptic : nil
      let sound = claim.sound == nil ? sound : nil
      claim.haptic = claim.haptic ?? haptic
      claim.sound = claim.sound ?? sound
      if sound != nil { claim.volume = volume }
      if claim.fired { claim.fire(haptic: haptic, sound: sound) }
      return "taken"
    }
    let claim = Claim()
    claim.haptic = haptic
    claim.sound = sound
    claim.volume = volume
    taken.setObject(claim, forKey: coordinator)
    let fire = {
      claim.fired = true
      claim.fire(haptic: claim.haptic, sound: claim.sound)
    }
    if coordinator.isInteractive {
      if let haptic { FeedbackHaptics.shared.prepare(haptic) }
      // an interruptible transition may say so more than once, each way: the first release that goes on, only (review, 2)
      coordinator.notifyWhenInteractionChanges { context in
        guard !context.isInteractive, !context.isCancelled else { return }
        MainActor.assumeIsolated {
          guard !claim.fired else { return }
          fire()
        }
      }
      return "swipe"
    }
    if coordinator.isCancelled { return "cancelled" }
    fire()
    return "now"
  }

  /** the transition of a navigation controller popping its top page, in any window of the app in front */
  private static func popping() -> UIViewControllerTransitionCoordinator? {
    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes where scene.activationState == .foregroundActive {
      for window in scene.windows {
        if let found = search(window.rootViewController) { return found }
      }
    }
    return nil
  }

  private static func search(_ controller: UIViewController?) -> UIViewControllerTransitionCoordinator? {
    guard let controller else { return nil }
    // a pop: the page leaving is no longer among the stack's pages (or UIKit says it's moving from it) and the page coming
    // in is one. A child's coordinator may be its parent's (a tab switching): its page coming in is never one of this
    // stack's, so it isn't taken (Codex's code review of §12, 3). The leaving page's own ties aren't asked: react-native-
    // screens detaches it from the stack as a swipe starts (no parent, no navigation controller, not moving), which
    // left every swipe to the router's end (the owner, 2026-12-13, on a phone: "still happens too late")
    if let stack = controller as? UINavigationController, let coordinator = stack.transitionCoordinator,
      let from = coordinator.viewController(forKey: .from), let to = coordinator.viewController(forKey: .to), from !== to,
      from.isMovingFromParent || !stack.viewControllers.contains(from), stack.viewControllers.contains(to)
    {
      return coordinator
    }
    for child in controller.children {
      if let found = search(child) { return found }
    }
    return search(controller.presentedViewController)
  }
}
