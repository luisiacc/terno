import Accelerate
import AVFoundation
import Foundation
import Speech

/// Plan 462 §3: dictation on this iPhone only. The recognizer is the device's own (`requiresOnDeviceRecognition`, and
/// `supportsOnDeviceRecognition` checked at the moment listening starts), the audio goes from the engine's tap straight
/// into the request (memory only, never a file), and everything about a session is undone when it ends: the tap, the
/// engine, the audio session's category. It has no logic beyond that: the composer decides what the words become.
///
/// One listening session can hold several phrases. A phrase ends when the speaker pauses (`pause`), when the recognizer
/// says its result is final, or at `stop`; the next phrase's request starts taking audio at once, so nothing said in
/// between is lost, and its task starts once the last one has given its final (one task at a time).
final class SpeechCore: @unchecked Sendable {
  enum Permission: String { case granted, denied, undetermined }

  struct Failure: Error {
    let code: String
    let message: String
  }

  /// what the module sends to JavaScript: (event name, body)
  var emit: (String, [String: Any]) -> Void = { _, _ in }

  /// the speaker paused this long after the last words: the phrase is finished
  private let pause: TimeInterval = 1.5
  /// nothing heard for this long: listening ends by itself
  private let silence: TimeInterval = 60
  /// a finished phrase whose final doesn't come within this: what was heard last is the final
  private let finalGrace: TimeInterval = 2.5
  /// at most this many level events a second
  private let levelInterval: TimeInterval = 1.0 / 15

  /// all state below changes on this queue; the recognizer's results arrive on it too
  private let queue = DispatchQueue(label: "dev.terno.speech")
  private lazy var resultQueue: OperationQueue = {
    let q = OperationQueue()
    q.maxConcurrentOperationCount = 1
    q.underlyingQueue = queue
    return q
  }()
  private var run: Run?
  private var cancelledThrough = 0

  /// one listening session, from `start` to its end
  private final class Run {
    let session: Int
    let recognizer: SFSpeechRecognizer
    let names: [String]
    let engine = AVAudioEngine()
    let saved: (category: AVAudioSession.Category, mode: AVAudioSession.Mode, options: AVAudioSession.CategoryOptions)
    var observers: [NSObjectProtocol] = []

    /// the request the microphone feeds (the tap's thread reads it under `lock`)
    let lock = NSLock()
    var feeding: SFSpeechAudioBufferRecognitionRequest?
    var lastLevelAt: TimeInterval = 0

    /// the phrase being recognized: its task, its request, its number, what it has heard so far
    var task: SFSpeechRecognitionTask?
    var taskRequest: SFSpeechAudioBufferRecognitionRequest?
    var taskToken = 0
    var phrase = 0
    var heard = ""
    var heardAt = Date()
    /// the phrase's audio has ended (a pause or stop); its final is due
    var ended = false
    var lastFinal = 0
    var failures = 0
    var phraseAt = Date()

    var lastSound = Date()
    var silenceTimer: DispatchSourceTimer?
    var stopping = false
    var stopReason = "stopped"

    init(session: Int, recognizer: SFSpeechRecognizer, names: [String], saved: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)) {
      self.session = session
      self.recognizer = recognizer
      self.names = names
      self.saved = (saved.0, saved.1, saved.2)
    }
  }

  // MARK: - Asking

  func permission() -> Permission {
    Self.combine(speech: SFSpeechRecognizer.authorizationStatus(), microphone: Self.microphone())
  }

  /// asks for what's undetermined (speech first, then the microphone), then answers for both
  func request(_ done: @escaping (Permission) -> Void) {
    let ask = {
      Self.askMicrophone { _ in done(self.permission()) }
    }
    if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
      SFSpeechRecognizer.requestAuthorization { status in
        if status == .authorized { ask() } else { done(self.permission()) }
      }
    } else if SFSpeechRecognizer.authorizationStatus() == .authorized {
      ask()
    } else {
      done(permission())
    }
  }

  /// on-device recognition for this language is there now (the device's own model, not a network one)
  func available(_ locale: String, _ done: @escaping (Bool) -> Void) {
    queue.async {
      // before Terno may use speech, `isAvailable` isn't documented to mean anything: the model alone decides then
      let authorized = SFSpeechRecognizer.authorizationStatus() == .authorized
      guard let recognizer = Self.recognizer(for: locale) else { return done(false) }
      done(!authorized || recognizer.isAvailable)
    }
  }

  // MARK: - Listening

  func start(session: Int, locale: String, names: [String], _ done: @escaping (Failure?) -> Void) {
    queue.async { [self] in
      guard session > self.cancelledThrough else { return done(Failure(code: "cancelled", message: "Dictation ended before it started")) }
      if self.run != nil { return done(Failure(code: "busy", message: "Dictation is already listening")) }
      if self.permission() != .granted { return done(Failure(code: "denied", message: "Terno may not use the microphone or speech recognition")) }
      // checked again now: a language's model can go between `available` and the tap
      guard let recognizer = Self.recognizer(for: locale), recognizer.isAvailable else {
        return done(Failure(code: "unavailable", message: "On-device speech recognition isn't available for this language"))
      }
      recognizer.queue = self.resultQueue

      let audio = AVAudioSession.sharedInstance()
      let run = Run(session: session, recognizer: recognizer, names: names, saved: (audio.category, audio.mode, audio.categoryOptions))
      do {
        // Leave system microphone processing on. The record category does not support ducking.
        try audio.setCategory(.record, mode: .default)
        try audio.setActive(true)
      } catch {
        self.restore(run)
        return done(Failure(code: "audio", message: "The microphone couldn't start: \(error.localizedDescription)"))
      }

      let input = run.engine.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else {
        self.restore(run)
        return done(Failure(code: "audio", message: "There's no microphone to listen with"))
      }
      run.feeding = Self.request(run.names)
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self, weak run] buffer, _ in
        guard let self, let run else { return }
        self.tap(run, buffer)
      }
      run.engine.prepare()
      do {
        try run.engine.start()
      } catch {
        input.removeTap(onBus: 0)
        self.restore(run)
        return done(Failure(code: "audio", message: "The microphone couldn't start: \(error.localizedDescription)"))
      }

      self.run = run
      self.observe(run)
      self.startSilenceTimer(run)
      if let request = run.lock.withLock({ run.feeding }) { self.beginPhrase(run, request) }
      done(nil)
    }
  }

  /// finish: the phrase in progress gives its final, then the session ends
  func stop(reason: String = "stopped") {
    queue.async {
      guard let run = self.run, !run.stopping else { return }
      run.stopping = true
      run.stopReason = reason
      self.stopListening(run)
      // a phrase whose audio already ended keeps its final coming; one still open ends now
      if run.task != nil {
        if !run.ended { self.endPhrase(run) }
      } else {
        self.finish(run, reason)
      }
    }
  }

  /// drop: the session ends at once, no final
  func cancel(session: Int) {
    queue.async {
      // A synchronous cancel can overtake the bridge's asynchronous start.
      self.cancelledThrough = max(self.cancelledThrough, session)
      guard let run = self.run, run.session == session else { return }
      self.teardown(run)
      self.emit("end", ["session": run.session, "reason": "cancelled"])
    }
  }

  /// the module is going away: stop without telling anyone
  func invalidate() {
    queue.sync {
      guard let run = self.run else { return }
      self.teardown(run)
    }
  }

  // MARK: - Phrases

  private func beginPhrase(_ run: Run, _ request: SFSpeechAudioBufferRecognitionRequest) {
    guard self.run === run else { return }
    run.phrase += 1
    run.taskToken += 1
    run.heard = ""
    run.ended = false
    run.phraseAt = Date()
    run.taskRequest = request
    let token = run.taskToken
    let phrase = run.phrase
    run.task = run.recognizer.recognitionTask(with: request) { [weak self, weak run] result, error in
      guard let self, let run, self.run === run, run.taskToken == token else { return }
      self.result(run, phrase: phrase, result, error)
    }
  }

  private func result(_ run: Run, phrase: Int, _ result: SFSpeechRecognitionResult?, _ error: Error?) {
    if let result {
      let text = result.bestTranscription.formattedString
      if !text.isEmpty {
        run.failures = 0
        run.lastSound = Date()
      }
      if result.isFinal {
        sendFinal(run, phrase: phrase, text.isEmpty ? run.heard : text)
        return phraseDone(run)
      }
      if text != run.heard {
        run.heard = text
        run.heardAt = Date()
        emit("partial", ["session": run.session, "phrase": phrase, "text": text])
        schedulePause(run)
      }
      return
    }
    guard error != nil else { return }
    // what was heard stays what was said, whatever the recognizer then failed at
    sendFinal(run, phrase: phrase, run.heard)
    // a recognizer that fails as soon as it starts, again and again, won't recover: listening ends
    if !run.ended {
      run.failures = Date().timeIntervalSince(run.phraseAt) < 2 ? run.failures + 1 : 0
      if run.failures >= 3 {
        emit("error", ["session": run.session, "code": "recognizer", "message": error?.localizedDescription ?? "Speech recognition stopped"])
        return finish(run, "error")
      }
    }
    phraseDone(run)
  }

  private func sendFinal(_ run: Run, phrase: Int, _ text: String) {
    guard phrase > run.lastFinal, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    run.lastFinal = phrase
    emit("final", ["session": run.session, "phrase": phrase, "text": text])
  }

  /// the phrase's audio is over: its final comes, the next phrase's request takes the microphone now
  private func endPhrase(_ run: Run) {
    guard !run.ended, let request = run.taskRequest else { return }
    run.ended = true
    run.lock.withLock { run.feeding = run.stopping ? nil : Self.request(run.names) }
    request.endAudio()
    awaitFinal(run)
  }

  /// a final that doesn't come in time: what was heard last is the final
  private func awaitFinal(_ run: Run) {
    let token = run.taskToken
    queue.asyncAfter(deadline: .now() + finalGrace) { [weak self, weak run] in
      guard let self, let run, self.run === run, run.taskToken == token, run.task != nil else { return }
      self.sendFinal(run, phrase: run.phrase, run.heard)
      run.task?.cancel()
      self.phraseDone(run)
    }
  }

  private func phraseDone(_ run: Run) {
    guard self.run === run else { return }
    run.taskToken += 1
    run.task = nil
    run.taskRequest = nil
    if run.stopping {
      // words said after the last pause and before Stop went to the next request: they're recognized too, then it ends
      let rest = run.lock.withLock { () -> SFSpeechAudioBufferRecognitionRequest? in
        defer { run.feeding = nil }
        return run.feeding
      }
      guard let rest else { return finish(run, run.stopReason) }
      rest.endAudio()
      beginPhrase(run, rest)
      run.ended = true
      return awaitFinal(run)
    }
    // the recognizer ended the phrase itself (or failed): the microphone moves to a new request; after a pause it
    // already has
    let next = run.lock.withLock { () -> SFSpeechAudioBufferRecognitionRequest in
      if run.feeding == nil || !run.ended { run.feeding = Self.request(run.names) }
      return run.feeding!
    }
    beginPhrase(run, next)
  }

  private func schedulePause(_ run: Run) {
    let token = run.taskToken
    let at = run.heardAt
    queue.asyncAfter(deadline: .now() + pause) { [weak self, weak run] in
      guard let self, let run, self.run === run, run.taskToken == token, run.heardAt == at, !run.ended else { return }
      self.endPhrase(run)
    }
  }

  // MARK: - Audio

  /// the tap's thread: the buffer goes to the request in memory, and a level now and then
  private func tap(_ run: Run, _ buffer: AVAudioPCMBuffer) {
    let now = Date.timeIntervalSinceReferenceDate
    let level: Float? = run.lock.withLock {
      run.feeding?.append(buffer)
      guard now - run.lastLevelAt >= levelInterval else { return nil }
      run.lastLevelAt = now
      return Self.level(buffer)
    }
    guard let level else { return }
    queue.async { [weak self, weak run] in
      guard let self, let run, self.run === run, !run.stopping else { return }
      self.emit("level", ["session": run.session, "level": Double(level)])
    }
  }

  private func stopListening(_ run: Run) {
    if run.engine.isRunning { run.engine.stop() }
    run.engine.inputNode.removeTap(onBus: 0)
  }

  private func finish(_ run: Run, _ reason: String) {
    guard self.run === run else { return }
    teardown(run)
    emit("end", ["session": run.session, "reason": reason])
  }

  private func teardown(_ run: Run) {
    run.taskToken += 1
    run.task?.cancel()
    run.task = nil
    run.taskRequest?.endAudio()
    run.taskRequest = nil
    run.lock.withLock {
      run.feeding?.endAudio()
      run.feeding = nil
    }
    run.silenceTimer?.cancel()
    run.silenceTimer = nil
    for observer in run.observers { NotificationCenter.default.removeObserver(observer) }
    run.observers = []
    stopListening(run)
    run.engine.reset()
    restore(run)
    if self.run === run { self.run = nil }
  }

  /// the audio session as it was before listening, and other apps' audio told it may resume
  private func restore(_ run: Run) {
    let audio = AVAudioSession.sharedInstance()
    try? audio.setActive(false, options: .notifyOthersOnDeactivation)
    try? audio.setCategory(run.saved.category, mode: run.saved.mode, options: run.saved.options)
  }

  private func startSilenceTimer(_ run: Run) {
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + 1, repeating: 1, leeway: .milliseconds(250))
    timer.setEventHandler { [weak self, weak run] in
      guard let self, let run, self.run === run, !run.stopping else { return }
      if Date().timeIntervalSince(run.lastSound) >= self.silence { self.stop(reason: "silence") }
    }
    run.silenceTimer = timer
    timer.resume()
  }

  /// a call, Siri, another app taking the audio, or the route changing (the engine stops itself): what was heard stays
  private func observe(_ run: Run) {
    let center = NotificationCenter.default
    let end: (Notification) -> Void = { [weak self] _ in self?.stop() }
    run.observers = [
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { note in
        let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
        if type == .began { end(note) }
      },
      center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: nil, using: end),
      center.addObserver(forName: .AVAudioEngineConfigurationChange, object: run.engine, queue: nil, using: end),
    ]
  }

  // MARK: - Helpers

  private static func request(_ names: [String]) -> SFSpeechAudioBufferRecognitionRequest {
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.contextualStrings = names
    request.taskHint = .dictation
    request.addsPunctuation = true
    return request
  }

  /// 0…1 from the buffer's loudness (−50 dB and below is 0)
  private static func level(_ buffer: AVAudioPCMBuffer) -> Float {
    guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
    var rms: Float = 0
    vDSP_rmsqv(data, 1, &rms, vDSP_Length(buffer.frameLength))
    let db = 20 * log10(max(rms, 0.000_001))
    return min(1, max(0, (db + 50) / 50))
  }

  /// The tag is a formatting default. Prefer the phone's own dialect in the same language (plan 494).
  static func recognizer(for tag: String) -> SFSpeechRecognizer? {
    let wanted = Locale(identifier: tag)
    let language = wanted.language.languageCode?.identifier ?? tag.lowercased()
    let supported = SFSpeechRecognizer.supportedLocales().filter { $0.language.languageCode?.identifier == language }
    var preferred: [String?] = []
    if Locale.current.language.languageCode?.identifier == language {
      preferred.append(Locale.current.region?.identifier)
      for id in Locale.preferredLanguages {
        let locale = Locale(identifier: id)
        if locale.language.languageCode?.identifier == language { preferred.append(locale.region?.identifier) }
      }
    }
    preferred.append(wanted.region?.identifier)
    preferred.append(Locale.Language(identifier: language).maximalIdentifier.split(separator: "-").last.map(String.init))
    var order: [Locale] = []
    for case let region? in preferred { order += supported.filter { $0.region?.identifier == region } }
    order += supported.sorted { $0.identifier < $1.identifier }
    var tried = Set<Locale>()
    for locale in order where tried.insert(locale).inserted {
      if let recognizer = SFSpeechRecognizer(locale: locale), recognizer.supportsOnDeviceRecognition { return recognizer }
    }
    return nil
  }

  private static func microphone() -> Permission {
    if #available(iOS 17.0, *) {
      switch AVAudioApplication.shared.recordPermission {
      case .granted: return .granted
      case .denied: return .denied
      default: return .undetermined
      }
    }
    switch AVAudioSession.sharedInstance().recordPermission {
    case .granted: return .granted
    case .denied: return .denied
    default: return .undetermined
    }
  }

  private static func askMicrophone(_ done: @escaping (Bool) -> Void) {
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: done)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(done)
    }
  }

  private static func combine(speech: SFSpeechRecognizerAuthorizationStatus, microphone: Permission) -> Permission {
    if speech == .denied || speech == .restricted || microphone == .denied { return .denied }
    if speech == .authorized && microphone == .granted { return .granted }
    return .undetermined
  }
}
