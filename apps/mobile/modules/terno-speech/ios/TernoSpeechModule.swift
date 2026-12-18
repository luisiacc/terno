import ExpoModulesCore

/// Plan 462 §3: dictation (SpeechCore) as JavaScript calls it: `available`, `permission`, `request`, `start`, `stop`,
/// `cancel`, and the events `partial`, `final`, `level`, `end`, `error`, each with the session JavaScript gave `start`.
/// Idle until `start`: no audio session, no recognizer. Going to the background ends listening, keeping what was heard.
public final class TernoSpeechModule: Module {
  private let core = SpeechCore()

  public func definition() -> ModuleDefinition {
    Name("TernoSpeech")

    Events("partial", "final", "level", "end", "error")

    OnCreate { [weak self] in
      self?.core.emit = { [weak self] name, body in self?.sendEvent(name, body) }
    }

    OnDestroy {
      self.core.invalidate()
    }

    OnAppEntersBackground {
      self.core.stop()
    }

    AsyncFunction("available") { (locale: String, promise: Promise) in
      self.core.available(locale) { promise.resolve($0) }
    }

    AsyncFunction("permission") { () -> String in
      self.core.permission().rawValue
    }

    AsyncFunction("request") { (promise: Promise) in
      self.core.request { promise.resolve($0.rawValue) }
    }

    AsyncFunction("start") { (session: Int, locale: String, names: [String], promise: Promise) in
      self.core.start(session: session, locale: locale, names: names) { failure in
        if let failure { promise.reject(failure.code, failure.message) } else { promise.resolve(nil) }
      }
    }

    Function("stop") {
      self.core.stop()
    }

    Function("cancel") { (session: Int) in
      self.core.cancel(session: session)
    }
  }
}
