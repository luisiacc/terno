// Plan 587: Apple's own speech recognition for Terno, Resources/bin/terno-speech (macOS 26 and later). Main runs it and
// writes the samples to its stdin: it never opens the microphone, writes no file and makes no network request of its own
// (macOS fetches a language's model from Apple the first time it's used).
//
//   terno-speech languages     one JSON line: [{"tag":"en-US","ready":true},…]; [] where macOS has no such recognizer
//   terno-speech listen TAG    stdin: a JSON line {"names":[…]} (spellings to expect; never an argument, which `ps`
//                              shows), then 16-bit little-endian mono samples at 16 kHz; its end finishes the last words.
//                              stdout, a JSON line each: {"type":"ready"}, {"type":"partial","text":…} (the phrase so
//                              far, whole), {"type":"final","text":…}, {"type":"done"}, or {"type":"error","code":…}
import AVFoundation
import Foundation
import Speech

func emit(_ value: Any) {
  guard let data = try? JSONSerialization.data(withJSONObject: value) else { return }
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func fail(_ code: String) -> Never {
  emit(["type": "error", "code": code])
  exit(1)
}

/// The two recognizers macOS 26 has: the better one for the languages it knows, dictation's own for the rest.
@available(macOS 26, *)
enum Model {
  case transcriber(SpeechTranscriber)
  case dictation(DictationTranscriber)

  static func find(_ tag: String) async -> Model? {
    let wanted = Locale(identifier: tag)
    if SpeechTranscriber.isAvailable, let locale = await SpeechTranscriber.supportedLocale(equivalentTo: wanted) {
      return .transcriber(SpeechTranscriber(locale: locale, preset: .progressiveTranscription))
    }
    if let locale = await DictationTranscriber.supportedLocale(equivalentTo: wanted) {
      return .dictation(DictationTranscriber(locale: locale, preset: .progressiveLongDictation))
    }
    return nil
  }

  var module: any SpeechModule {
    switch self {
    case .transcriber(let m): return m
    case .dictation(let m): return m
    }
  }

  func results(_ each: (String, Bool) -> Void) async throws {
    switch self {
    case .transcriber(let m): for try await r in m.results { each(String(r.text.characters), r.isFinal) }
    case .dictation(let m): for try await r in m.results { each(String(r.text.characters), r.isFinal) }
    }
  }
}

@available(macOS 26, *)
func languages() async {
  var ready: [String: Bool] = [:]
  for locale in await DictationTranscriber.supportedLocales { ready[locale.identifier(.bcp47)] = false }
  for locale in await DictationTranscriber.installedLocales { ready[locale.identifier(.bcp47)] = true }
  // where both know a language, the transcriber is the one that listens: its model is the one that counts
  if SpeechTranscriber.isAvailable {
    for locale in await SpeechTranscriber.supportedLocales { ready[locale.identifier(.bcp47)] = false }
    for locale in await SpeechTranscriber.installedLocales { ready[locale.identifier(.bcp47)] = true }
  }
  emit(ready.keys.sorted().map { ["tag": $0, "ready": ready[$0]!] as [String: Any] })
}

/// stdin's first line, a byte at a time: what follows it is audio
func header() -> [String] {
  var line = Data()
  while line.count < 16 * 1024 {
    guard let byte = try? FileHandle.standardInput.read(upToCount: 1), let b = byte.first else { return [] }
    if b == 0x0A { break }
    line.append(b)
  }
  let value = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any]
  return value?["names"] as? [String] ?? []
}

@available(macOS 26, *)
func listen(_ tag: String) async {
  let names = header()
  guard let model = await Model.find(tag) else { fail("unavailable") }
  do {
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [model.module]) { try await request.downloadAndInstall() }
  } catch { fail("model") }
  guard let target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [model.module]),
        let source = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)
  else { fail("audio") }
  let converter = source == target ? nil : AVAudioConverter(from: source, to: target)
  let analyzer = SpeechAnalyzer(modules: [model.module])
  do {
    if !names.isEmpty {
      let context = AnalysisContext()
      context.contextualStrings[.general] = names
      try await analyzer.setContext(context)
    }
    // the analyzer takes the samples at its own pace: past this many waiting, stdin isn't read, so main sees it fill
    let room = DispatchSemaphore(value: 256)
    let (stream, feed) = AsyncStream<AnalyzerInput>.makeStream()
    let inputs = stream.map { input in room.signal(); return input }
    let results = Task {
      try await model.results { text, final in emit(["type": final ? "final" : "partial", "text": text]) }
    }
    try await analyzer.start(inputSequence: inputs)
    emit(["type": "ready"])
    // stdin is read off the concurrency pool: a read blocks until samples come
    let give = { (buffer: AVAudioPCMBuffer) in
      guard buffer.frameLength > 0 else { return }
      room.wait()
      feed.yield(AnalyzerInput(buffer: buffer))
    }
    /// `buffer` in the analyzer's format; nil: the converter's own last samples
    let convert = { (converter: AVAudioConverter, buffer: AVAudioPCMBuffer?) in
      let frames = AVAudioFrameCount(Double(buffer?.frameLength ?? 0) * target.sampleRate / source.sampleRate) + 1024
      guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: frames) else { fail("audio") }
      var given = false
      let status = converter.convert(to: out, error: nil) { _, status in
        guard let buffer else { status.pointee = .endOfStream; return nil }
        if given { status.pointee = .noDataNow; return nil }
        given = true
        status.pointee = .haveData
        return buffer
      }
      if status == .error { fail("audio") }
      give(out)
    }
    let reader = Thread {
      var odd = Data()
      while true {
        let data = FileHandle.standardInput.availableData
        if data.isEmpty { break }
        odd.append(data)
        let count = odd.count / 2
        guard count > 0, let buffer = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: AVAudioFrameCount(count)) else { continue }
        buffer.frameLength = AVAudioFrameCount(count)
        odd.withUnsafeBytes { raw in _ = memcpy(buffer.int16ChannelData![0], raw.baseAddress!, count * 2) }
        odd = Data(odd.dropFirst(count * 2))
        if let converter { convert(converter, buffer) } else { give(buffer) }
      }
      // a word right before Stop was dropped by the recognizer ("a las diez" ended "a las"): it's given the pause it waits for
      if let quiet = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: 12_000) {
        quiet.frameLength = 12_000
        memset(quiet.int16ChannelData![0], 0, 24_000)
        if let converter { convert(converter, quiet) } else { give(quiet) }
      }
      if let converter { convert(converter, nil) }
      feed.finish()
    }
    reader.start()
    try await analyzer.finalizeAndFinishThroughEndOfInput()
    try await results.value
    emit(["type": "done"])
  } catch { fail("recognizer") }
}

@main struct TernoSpeech {
  static func main() async {
    let args = CommandLine.arguments
    switch args.count > 1 ? args[1] : "" {
    case "languages":
      if #available(macOS 26, *) { await languages() } else { emit([Any]()) }
    case "listen" where args.count > 2:
      if #available(macOS 26, *) { await listen(args[2]) } else { fail("unavailable") }
    default:
      FileHandle.standardError.write(Data("usage: terno-speech languages | listen TAG\n".utf8))
      exit(64)
    }
  }
}
