package dev.terno.speech

import android.Manifest
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.annotation.RequiresApi
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.interfaces.permissions.PermissionsResponse
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Locale
import java.util.concurrent.Executor

/**
 * Plan 462 §3: dictation on this phone only, as JavaScript calls it (the same calls and events as iOS's). Only the
 * on-device recognizer ([SpeechRecognizer.createOnDeviceSpeechRecognizer]), and only where Android 13+ can say the
 * language is installed on the device ([SpeechRecognizer.checkRecognitionSupport]); before 13 nothing is offered. The
 * recognizer holds the audio, in memory; after each phrase's results it listens again, until `stop`. Everything runs
 * on the main thread, which the recognizer requires.
 */
class TernoSpeechModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val mainExecutor = Executor { main.post(it) }
  private var run: Run? = null
  /** stop, background and destroy invalidate any outstanding language check */
  private var starts = 0
  /** Expo can dispatch a synchronous cancel before its asynchronous start. Session ids only increase. */
  private var cancelledThrough = 0

  private class Run(val session: Int, val recognizer: SpeechRecognizer, val intent: Intent, var pending: Promise?) {
    // startListening only queues work. Some recognizers deliver sound before their ready callback.
    fun ready() {
      pending?.resolve(null)
      pending = null
    }

    var phrase = 1
    var heard = ""
    var lastFinal = 0
    var lastSound = SystemClock.elapsedRealtime()
    var lastLevelAt = 0L
    var stopping = false
    var stopReason = "stopped"
    var failures = 0
    var phraseAt = SystemClock.elapsedRealtime()
    var silence: Runnable? = null
    var grace: Runnable? = null
  }

  override fun definition() = ModuleDefinition {
    Name("TernoSpeech")

    Events("partial", "final", "level", "end", "error")

    OnDestroy {
      onMain {
        starts++
        run?.let { teardown(it) }
      }
    }

    OnActivityEntersBackground {
      onMain {
        starts++
        stop("stopped")
      }
    }

    AsyncFunction("available") { locale: String, promise: Promise ->
      onMain { resolveLocale(locale) { promise.resolve(it != null) } }
    }

    AsyncFunction("permission") { promise: Promise ->
      val permissions = appContext.permissions ?: return@AsyncFunction promise.resolve("undetermined")
      permissions.getPermissions({ promise.resolve(status(it, asked = false)) }, Manifest.permission.RECORD_AUDIO)
    }

    AsyncFunction("request") { promise: Promise ->
      val permissions = appContext.permissions ?: return@AsyncFunction promise.resolve("undetermined")
      // The permission activity pauses the host. Only a real stop should abandon the request (plan 494).
      val lifecycle = (appContext.currentActivity as? LifecycleOwner)?.lifecycle
      if (lifecycle?.currentState != Lifecycle.State.RESUMED) return@AsyncFunction promise.resolve("cancelled")
      val observer = object : DefaultLifecycleObserver {
        var stopped = false
        override fun onStop(owner: LifecycleOwner) {
          stopped = true
          lifecycle.removeObserver(this)
          promise.resolve("cancelled")
        }
      }
      lifecycle.addObserver(observer)
      permissions.askForPermissions({
        lifecycle.removeObserver(observer)
        if (!observer.stopped) promise.resolve(status(it, asked = true))
      }, Manifest.permission.RECORD_AUDIO)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("start") { session: Int, locale: String, names: List<String>, promise: Promise ->
      onMain { start(session, locale, names, promise) }
    }

    Function("stop") {
      onMain {
        starts++
        stop("stopped")
      }
    }

    Function("cancel") { session: Int ->
      onMain {
        cancelledThrough = maxOf(cancelledThrough, session)
        run?.takeIf { it.session == session }?.let {
          teardown(it)
          send("end", it, "reason" to "cancelled")
        }
      }
    }
  }

  /** the recognizer lives on the main thread */
  private fun onMain(block: () -> Unit) {
    main.post(block)
  }

  /** refused with "ask again" left is still undetermined: the next tap asks; once asked and refused, it's denied */
  private fun status(result: Map<String, PermissionsResponse>, asked: Boolean): String {
    val response = result[Manifest.permission.RECORD_AUDIO] ?: return "undetermined"
    return when (response.status) {
      PermissionsStatus.GRANTED -> "granted"
      PermissionsStatus.DENIED -> if (asked || !response.canAskAgain) "denied" else "undetermined"
      else -> "undetermined"
    }
  }

  private fun granted(): Boolean = appContext.permissions?.hasGrantedPermissions(Manifest.permission.RECORD_AUDIO) == true

  // The probe asks only about the language. No recipient names or optional formatting during discovery.
  private fun resolveLocale(tag: String, done: (String?) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return done(null)
    val ctx = appContext.reactContext ?: return done(null)
    if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)) return done(null)
    checkSupport(ctx, tag, done)
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun checkSupport(ctx: Context, tag: String, done: (String?) -> Unit) {
    val recognizer = try { SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx) } catch (e: Exception) { return done(null) }
    var answered = false
    val answer = { value: String? ->
      if (!answered) {
        answered = true
        recognizer.destroy()
        done(value)
      }
    }
    try {
      recognizer.checkRecognitionSupport(recognizerIntent(tag), mainExecutor, object : RecognitionSupportCallback {
        override fun onSupportResult(support: RecognitionSupport) {
          answer(pick(tag, support.installedOnDeviceLanguages))
        }

        override fun onError(error: Int) {
          answer(null)
        }
      })
    } catch (e: Exception) {
      answer(null)
    }
  }

  private fun pick(tag: String, installed: List<String>): String? {
    fun locale(s: String) = Locale.forLanguageTag(s.replace('_', '-'))
    val wanted = locale(tag)
    val same = installed.filter { locale(it).language == wanted.language }
    val phone = Locale.getDefault()
    return same.firstOrNull { phone.language == wanted.language && phone.country.isNotEmpty() && locale(it).country == phone.country }
      ?: same.firstOrNull { locale(it) == wanted }
      ?: same.firstOrNull()
  }

  private fun recognizerIntent(tag: String) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    putExtra(RecognizerIntent.EXTRA_LANGUAGE, tag)
    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
  }

  private fun start(session: Int, locale: String, names: List<String>, promise: Promise) {
    if (session <= cancelledThrough) return promise.reject("cancelled", "Dictation ended before it started", null)
    if (run != null) return promise.reject("busy", "Dictation is already listening", null)
    if (!granted()) return promise.reject("denied", "Terno may not use the microphone", null)
    // checked again now: the language's model can go between `available` and the tap
    val ticket = ++starts
    resolveLocale(locale) { tag ->
      // stopped, cancelled or sent to the background while the language was checked: the microphone never opens
      if (ticket != starts || session <= cancelledThrough) return@resolveLocale promise.reject("cancelled", "Dictation was stopped before it began", null)
      val ctx = appContext.reactContext
      if (tag == null || ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        return@resolveLocale promise.reject("unavailable", "On-device speech recognition isn't available for this language", null)
      }
      if (run != null) return@resolveLocale promise.reject("busy", "Dictation is already listening", null)
      val recognizer = try { SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx) } catch (e: Exception) {
        return@resolveLocale promise.reject("unavailable", e.message ?: "On-device speech recognition isn't available", null)
      }
      val intent = recognizerIntent(tag).apply {
        // Android 13+ can return formatted text followed by the raw result.
        putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 2)
        if (names.isNotEmpty()) putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, ArrayList(names))
      }
      val next = Run(session, recognizer, intent, promise)
      recognizer.setRecognitionListener(listener(next))
      run = next
      try {
        recognizer.startListening(next.intent)
      } catch (e: Exception) {
        teardown(next, "audio")
        return@resolveLocale
      }
      if (run === next) watchSilence(next)
    }
  }

  /** finish: the phrase in progress gives its final, then the session ends */
  private fun stop(reason: String) {
    val current = run ?: return
    if (current.stopping) return
    current.stopping = true
    current.stopReason = reason
    current.recognizer.stopListening()
    // a final that doesn't come in time: what was heard last is the final
    val grace = Runnable {
      if (run === current) {
        sendFinal(current, current.heard)
        finish(current, current.stopReason)
      }
    }
    current.grace = grace
    main.postDelayed(grace, FINAL_GRACE_MS)
  }

  private fun listener(r: Run) = object : RecognitionListener {
    override fun onReadyForSpeech(params: Bundle?) = r.ready()
    override fun onBeginningOfSpeech() = r.ready()
    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() {}
    override fun onEvent(eventType: Int, params: Bundle?) {}

    override fun onRmsChanged(rmsdB: Float) {
      if (run !== r || r.stopping) return
      r.ready()
      val now = SystemClock.elapsedRealtime()
      if (now - r.lastLevelAt < LEVEL_INTERVAL_MS) return
      r.lastLevelAt = now
      // the recognizer's loudness runs about −2…10 dB
      send("level", r, "level" to ((rmsdB + 2f) / 12f).coerceIn(0f, 1f).toDouble())
    }

    override fun onPartialResults(partialResults: Bundle?) {
      if (run !== r) return
      val text = text(partialResults) ?: return
      if (text.isNotBlank()) {
        r.ready()
        r.lastSound = SystemClock.elapsedRealtime()
        r.failures = 0
      }
      if (text == r.heard) return
      r.heard = text
      send("partial", r, "phrase" to r.phrase, "text" to text)
    }

    override fun onResults(results: Bundle?) {
      if (run !== r) return
      val text = text(results)
      if (!text.isNullOrBlank()) {
        r.ready()
        r.lastSound = SystemClock.elapsedRealtime()
      }
      sendFinal(r, if (text.isNullOrBlank()) r.heard else text)
      next(r)
    }

    override fun onError(error: Int) {
      if (run !== r) return
      // what was heard stays what was said, whatever the recognizer then failed at
      sendFinal(r, r.heard)
      when (error) {
        // nothing said, or a pause too long for one phrase: listen again (the silence watch ends it in time)
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> next(r)
        SpeechRecognizer.ERROR_CLIENT -> if (r.stopping) finish(r, r.stopReason) else next(r)
        else -> {
          val code = when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "denied"
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "unavailable"
            SpeechRecognizer.ERROR_AUDIO -> "audio"
            else -> "recognizer"
          }
          send("error", r, "code" to code, "message" to "Speech recognition stopped ($error)")
          finish(r, "error")
        }
      }
    }
  }

  /** the phrase is over: the next one listens, unless this was the last */
  private fun next(r: Run) {
    if (run !== r) return
    if (r.stopping) return finish(r, r.stopReason)
    val now = SystemClock.elapsedRealtime()
    // a recognizer that fails as soon as it starts, again and again, won't recover: listening ends
    r.failures = if (now - r.phraseAt < 500) r.failures + 1 else 0
    if (r.failures >= 5) {
      send("error", r, "code" to "recognizer", "message" to "Speech recognition keeps stopping")
      return finish(r, "error")
    }
    r.phrase += 1
    r.heard = ""
    r.phraseAt = now
    try {
      r.recognizer.startListening(r.intent)
    } catch (e: Exception) {
      send("error", r, "code" to "audio", "message" to (e.message ?: "The microphone couldn't start"))
      finish(r, "error")
    }
  }

  private fun sendFinal(r: Run, text: String) {
    if (r.phrase <= r.lastFinal || text.isBlank()) return
    r.lastFinal = r.phrase
    send("final", r, "phrase" to r.phrase, "text" to text)
  }

  private fun watchSilence(r: Run) {
    val tick = object : Runnable {
      override fun run() {
        if (run !== r || r.stopping) return
        if (SystemClock.elapsedRealtime() - r.lastSound >= SILENCE_MS) return stop("silence")
        main.postDelayed(this, 1000)
      }
    }
    r.silence = tick
    main.postDelayed(tick, 1000)
  }

  private fun finish(r: Run, reason: String) {
    if (run !== r) return
    teardown(r, if (reason == "error") "recognizer" else "cancelled")
    send("end", r, "reason" to reason)
  }

  private fun teardown(r: Run, code: String = "cancelled") {
    r.pending?.reject(code, "Dictation ended before the microphone was ready", null)
    r.pending = null
    r.silence?.let { main.removeCallbacks(it) }
    r.grace?.let { main.removeCallbacks(it) }
    try {
      r.recognizer.cancel()
    } catch (_: Exception) {}
    r.recognizer.destroy()
    if (run === r) run = null
  }

  // An explicitly empty partial retracts earlier words. A missing list says nothing about them.
  private fun text(bundle: Bundle?): String? {
    val results = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
    if (results.isNullOrEmpty()) return null
    return results.firstOrNull { !it.isNullOrBlank() } ?: ""
  }

  private fun send(name: String, r: Run, vararg body: Pair<String, Any>) {
    sendEvent(name, mapOf("session" to r.session, *body))
  }

  private companion object {
    const val SILENCE_MS = 60_000L
    const val FINAL_GRACE_MS = 2_500L
    const val LEVEL_INTERVAL_MS = 66L
  }
}
