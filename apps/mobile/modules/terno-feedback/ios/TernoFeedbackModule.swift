import ExpoModulesCore

/**
 * Plan 437 §11: the phone's UI sounds and haptics, for JS (`index.ts`), the way iOS makes its own. Every rule (when, which,
 * whether at all) is JS's; this only plays and feels.
 */
public class TernoFeedbackModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TernoFeedback")

    OnDestroy { FeedbackSounds.shared.forget() }

    /** the chosen pair of bundled sounds (`open-hollow`, `back-wood`) loaded and readied; any other let go once quiet */
    Function("keep") { (names: [String]) in FeedbackSounds.shared.keep(names) }

    /** plays it from its start at `volume` (0–1); returns at once, the sound's own queue plays it */
    Function("play") { (name: String, volume: Double) in FeedbackSounds.shared.play(name, volume: Float(volume)) }

    /** whatever is sounding stops (the app went behind) */
    Function("stop") { FeedbackSounds.shared.stop() }

    /** stopped and let go (Sounds turned off) */
    Function("forget") { FeedbackSounds.shared.forget() }

    /** the haptic engine readied for a feedback about to come (`light`, `soft`…): Apple's advice as an interaction begins */
    AsyncFunction("prepare") { (kind: String) in
      MainActor.assumeIsolated { FeedbackHaptics.shared.prepare(kind) }
    }.runOnQueue(.main)

    /**
     * going back, as the stack starts taking the screen in front away (plan 437 §12): felt (`haptic`) and heard (`sound`,
     * at `volume`) now if a pop is under way, as a swipe is let go and goes on, or not at all; `none` leaves it to JS
     */
    AsyncFunction("back") { (sound: String?, volume: Double, haptic: String?) -> String in
      MainActor.assumeIsolated { FeedbackBack.start(sound: sound, volume: Float(volume), haptic: haptic) }
    }.runOnQueue(.main)

    /** a feedback felt: an impact's style, `selection`, or a notification's `success`, `warning` or `error` */
    AsyncFunction("impact") { (kind: String) in
      MainActor.assumeIsolated { FeedbackHaptics.shared.fire(kind) }
    }.runOnQueue(.main)
  }
}
