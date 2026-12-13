import AVFoundation

/**
 * Plan 437 §11: the UI sounds through AVAudioPlayer, Apple's player for short sounds an app plays itself, in the ambient
 * session: it mixes with what's playing, the Ring/Silent switch silences it, and it goes where the rest of the phone's
 * audio goes (AirPods too; System Sound Services, the keyboard's API, plays only from the phone's own speaker and one
 * sound at a time: Codex's review of §11, 1 and 4). A player per sound, loaded and readied (`warm`) ahead, so a play
 * only starts it; it keeps no timer, so nothing runs between sounds. Every player is touched on one queue of its own:
 * never the main thread (a push animating there never holds a sound back) and never JS's.
 */
// its state is only touched on `queue`
final class FeedbackSounds: @unchecked Sendable {
  static let shared = FeedbackSounds()

  private let queue = DispatchQueue(label: "app.terno.feedback.sounds", qos: .userInteractive)
  private var players: [String: AVAudioPlayer] = [:]
  private var sessionSet = false

  /** the pod's resource bundle (`TernoFeedbackSounds`), copied into the app beside the code */
  private lazy var bundle: Bundle? = {
    for host in [Bundle(for: FeedbackSounds.self), Bundle.main] {
      if let url = host.url(forResource: "TernoFeedbackSounds", withExtension: "bundle"), let found = Bundle(url: url) { return found }
    }
    return nil
  }()

  /** a bundled sound (`open-felt`) loaded and readied */
  func warm(_ name: String) {
    queue.async { _ = self.player(name) }
  }

  /** from its start, at `volume`; one already sounding starts again (the newest wins), another sound plays over it */
  func play(_ name: String, volume: Float) {
    queue.async {
      guard let player = self.player(name) else { return }
      player.volume = volume
      player.currentTime = 0
      player.play()
    }
  }

  /** whatever is sounding, stopped (the players stay ready) */
  func stop() {
    queue.async {
      for player in self.players.values where player.isPlaying {
        player.stop()
        player.currentTime = 0
      }
    }
  }

  /** stopped and let go (Sounds off: nothing held) */
  func forget() {
    queue.async {
      for player in self.players.values { player.stop() }
      self.players.removeAll()
    }
  }

  private func player(_ name: String) -> AVAudioPlayer? {
    if let made = players[name] { return made }
    // a name, never a path: only the bundle's own files
    guard !name.isEmpty, name.allSatisfy({ $0.isLetter || $0 == "-" }), let url = bundle?.url(forResource: name, withExtension: "wav") else { return nil }
    // before anything readies the hardware: the default category would stop the person's music
    ambient()
    guard let made = try? AVAudioPlayer(contentsOf: url) else { return nil }
    made.prepareToPlay()
    players[name] = made
    return made
  }

  /**
   * The ambient category, once, unless another part of the app chose one (the What matters reel asks expo-audio for the
   * same: mixing, and silent on silent)
   */
  private func ambient() {
    guard !sessionSet else { return }
    sessionSet = true
    let session = AVAudioSession.sharedInstance()
    if session.category == .soloAmbient { try? session.setCategory(.ambient) }
  }
}
