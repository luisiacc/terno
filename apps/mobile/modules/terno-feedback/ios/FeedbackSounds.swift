import AVFoundation

/**
 * Plan 437 §11: the UI sounds through AVAudioPlayer, Apple's player for short sounds an app plays itself, in the ambient
 * session: it mixes with what's playing, the Ring/Silent switch silences it, and it goes where the rest of the phone's
 * audio goes (AirPods too; System Sound Services, the keyboard's API, plays only from the phone's own speaker and one
 * sound at a time: Codex's review of §11, 1 and 4). A player per chosen sound, loaded and readied ahead, and readied
 * again each time it finishes (finishing or stopping undoes the readying), so a play only starts it; it keeps no timer,
 * so nothing runs between sounds. Only the chosen pair is kept (`keep`): another one played (Settings trying a choice)
 * goes once it finishes. Every player is touched on one queue of its own: never the main thread (a push animating there
 * never holds a sound back) and never JS's.
 */
// its state is only touched on `queue`, but for `generation`, behind `lock`
final class FeedbackSounds: @unchecked Sendable {
  static let shared = FeedbackSounds()

  private let queue = DispatchQueue(label: "app.terno.feedback.sounds", qos: .userInteractive)
  private var players: [String: AVAudioPlayer] = [:]
  private var kept: Set<String> = []
  private var sessionSet = false
  /** says when a player finishes (a delegate of its own: conforming here would tie the whole class to the main actor) */
  private lazy var finished = Finished { [weak self] player in self?.finished(player) }
  /** bumped by each stop: a play asked for before it never starts (Codex's code review of §11, 3) */
  private let lock = NSLock()
  private var generation = 0

  /** the pod's resource bundle (`TernoFeedbackSounds`), copied into the app beside the code */
  private lazy var bundle: Bundle? = {
    for host in [Bundle(for: FeedbackSounds.self), Bundle.main] {
      if let url = host.url(forResource: "TernoFeedbackSounds", withExtension: "bundle"), let found = Bundle(url: url) { return found }
    }
    return nil
  }()

  /** the chosen pair: loaded and readied, and every other player let go once it's quiet */
  func keep(_ names: [String]) {
    queue.async {
      self.kept = Set(names)
      for (name, player) in self.players where !self.kept.contains(name) && !player.isPlaying {
        self.players[name] = nil
      }
      for name in names { _ = self.player(name) }
    }
  }

  /** from its start, at `volume`; one already sounding starts again (the newest wins), another sound plays over it */
  func play(_ name: String, volume: Float) {
    play(name, volume: volume, since: current())
  }

  /** a play asked for earlier (as a swipe began) and made now: never if a stop came between (Codex's code review of §12, 4) */
  func play(_ name: String, volume: Float, since asked: Int) {
    queue.async {
      guard let player = self.player(name), asked == self.current() else { return }
      player.volume = volume
      player.currentTime = 0
      if !player.play() && !self.kept.contains(name) { self.players[name] = nil }
    }
  }

  /** whatever is sounding, or asked for and not yet started, stopped (only the chosen pair stays ready) */
  func stop() {
    bump()
    queue.async {
      for (name, player) in self.players {
        if !self.kept.contains(name) {
          player.stop()
          self.players[name] = nil
        } else if player.isPlaying {
          player.stop()
          player.currentTime = 0
          player.prepareToPlay()
        }
      }
    }
  }

  /** stopped and let go (Sounds off: nothing held) */
  func forget() {
    bump()
    queue.async {
      for player in self.players.values { player.stop() }
      self.players.removeAll()
      self.kept.removeAll()
    }
  }

  private func finished(_ player: AVAudioPlayer) {
    queue.async {
      guard let name = self.players.first(where: { $0.value === player })?.key else { return }
      if self.kept.contains(name) { player.prepareToPlay() } else { self.players[name] = nil }
    }
  }

  /** the stops so far, for a play asked for now and made later */
  func current() -> Int {
    lock.lock()
    defer { lock.unlock() }
    return generation
  }

  private func bump() {
    lock.lock()
    generation += 1
    lock.unlock()
  }

  private func player(_ name: String) -> AVAudioPlayer? {
    if let made = players[name] { return made }
    // a name, never a path: only the bundle's own files; and nothing readies the hardware in a category that would stop
    // the person's music
    guard !name.isEmpty, name.allSatisfy({ $0.isLetter || $0 == "-" }), let url = bundle?.url(forResource: name, withExtension: "wav"), ambient(),
          let made = try? AVAudioPlayer(contentsOf: url) else { return nil }
    made.delegate = finished
    // a readying that fails is done by play itself
    made.prepareToPlay()
    players[name] = made
    return made
  }

  /**
   * The ambient category, unless another part of the app chose one (the What matters reel asks expo-audio for the same:
   * mixing, and silent on silent). Never the default, solo ambient, which stops the person's music: false while it can't
   * be left, and tried again next time (Codex's code review of §11, 1).
   */
  private func ambient() -> Bool {
    if sessionSet { return true }
    let session = AVAudioSession.sharedInstance()
    if session.category == .soloAmbient {
      guard (try? session.setCategory(.ambient)) != nil else { return false }
    }
    sessionSet = true
    return true
  }
}

/** a player's end, handed on (AVFoundation calls it on a thread of its own; the sounds move it to their queue) */
private final class Finished: NSObject, AVAudioPlayerDelegate, @unchecked Sendable {
  private nonisolated let done: @Sendable (AVAudioPlayer) -> Void

  nonisolated init(_ done: @escaping @Sendable (AVAudioPlayer) -> Void) {
    self.done = done
  }

  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    done(player)
  }
}
