import Foundation
import AVFoundation
import Speech

// Panvo macOS Native Speech-to-Text Helper
// Streams NDJSON events to stdout:
//   {"type":"ready","locale":"zh-CN","sampleRate":48000,"channels":1,"onDeviceSupported":true,"onDeviceUsed":true,"firstAudioMs":410,"warm":false}
//   {"type":"partial","text":"..."}
//   {"type":"final","text":"..."}
//   {"type":"level","rms":0.12}
//   {"type":"paused","reason":"..."}
//   {"type":"error","code":"...","message":"..."}
//
// In --keep-alive mode, AVAudioEngine stays warm across turns and accepts stdin commands:
//   listen          -> immediately start a new recognition task on the already-running audio engine
//   pause           -> stop current recognition task while keeping AVAudioEngine warm
//   quit            -> stop audio engine and exit cleanly

final class PanvoSpeechRunner {
  private let localeId: String
  private let keepAlive: Bool
  private let audioEngine = AVAudioEngine()
  private let emitQueue = DispatchQueue(label: "panvo.speech.emit")
  private let stdinQueue = DispatchQueue(label: "panvo.speech.stdin")
  private let reqLock = NSLock()
  private let startTime = Date()
  private var turnStartTime = Date()
  private var recognizer: SFSpeechRecognizer?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var lastText: String = ""
  private var lastLevelEmit: TimeInterval = 0
  private var stopped = false
  private var engineRunning = false
  private var listening = false
  private var onDeviceSupported = false
  private var onDeviceUsed = false
  private var didFallbackMode = false
  private let preferOnDevice: Bool
  private var readyEmitted = false
  private var localeOut: String = "zh-CN"
  private var sampleRateOut: Int = 0
  private var channelsOut: Int = 1

  init(localeId: String, keepAlive: Bool = false, preferOnDevice: Bool = false) {
    self.localeId = localeId
    self.keepAlive = keepAlive
    self.preferOnDevice = preferOnDevice
  }

  private func emit(_ obj: [String: Any]) {
    emitQueue.async {
      guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
            let line = String(data: data, encoding: .utf8) else { return }
      FileHandle.standardOutput.write(Data((line + "\n").utf8))
      fflush(stdout)
    }
  }

  private func emitError(_ code: String, _ message: String) {
    emit(["type": "error", "code": code, "message": message])
  }

  private func flushAndExit(_ code: Int32) -> Never {
    emitQueue.sync {}
    exit(code)
  }

  private func currentRequest() -> SFSpeechAudioBufferRecognitionRequest? {
    reqLock.lock()
    let r = request
    reqLock.unlock()
    return r
  }

  private func isListening() -> Bool {
    reqLock.lock()
    let v = listening
    reqLock.unlock()
    return v
  }

  private func emitReadyIfNeeded(warm: Bool = false) {
    reqLock.lock()
    let shouldEmit = !readyEmitted
    if shouldEmit { readyEmitted = true }
    let usedOnDevice = onDeviceUsed
    let loc = localeOut
    let sr = sampleRateOut
    let ch = channelsOut
    reqLock.unlock()
    guard shouldEmit else { return }
    let firstAudioMs = warm ? 0 : Int(Date().timeIntervalSince(turnStartTime) * 1000)
    emit([
      "type": "ready",
      "locale": loc,
      "sampleRate": sr,
      "channels": ch,
      "onDeviceSupported": onDeviceSupported,
      "onDeviceUsed": usedOnDevice,
      "firstAudioMs": firstAudioMs,
      "warm": warm,
    ])
  }

  func start() {
    if keepAlive {
      startStdinListener()
    }
    SFSpeechRecognizer.requestAuthorization { [weak self] status in
      DispatchQueue.main.async {
        guard let self = self else { return }
        switch status {
        case .authorized:
          self.requestMicAndRun()
        case .denied:
          self.emitError("not_authorized", "Speech recognition permission denied")
          self.flushAndExit(1)
        case .restricted:
          self.emitError("restricted", "Speech recognition is restricted on this device")
          self.flushAndExit(1)
        case .notDetermined:
          self.emitError("not_authorized", "Speech recognition authorization not determined")
          self.flushAndExit(1)
        @unknown default:
          self.emitError("not_authorized", "Unknown speech authorization status")
          self.flushAndExit(1)
        }
      }
    }
  }

  private func startStdinListener() {
    stdinQueue.async { [weak self] in
      while let line = readLine() {
        let cmd = line.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if cmd.isEmpty { continue }
        DispatchQueue.main.async {
          guard let self = self, !self.stopped else { return }
          if cmd == "pause" {
            self.pauseRecognition(reason: "command")
          } else if cmd == "listen" || cmd.hasPrefix("listen ") {
            self.resumeRecognition()
          } else if cmd == "quit" || cmd == "stop" {
            self.stopGracefully()
          }
        }
      }
      // Parent closed stdin -> exit cleanly so no orphan process remains
      DispatchQueue.main.async {
        self?.cleanupAndExit(0)
      }
    }
  }

  private func requestMicAndRun() {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized:
      beginRecognition()
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
        DispatchQueue.main.async {
          guard let self = self else { return }
          if granted {
            self.beginRecognition()
          } else {
            self.emitError("mic_denied", "Microphone permission denied")
            self.flushAndExit(1)
          }
        }
      }
    case .denied, .restricted:
      emitError("mic_denied", "Microphone permission denied or restricted")
      flushAndExit(1)
    @unknown default:
      emitError("mic_denied", "Unknown microphone authorization status")
      flushAndExit(1)
    }
  }

  private func teardownRecognitionTask() {
    reqLock.lock()
    let activeReq = request
    request = nil
    listening = false
    reqLock.unlock()
    activeReq?.endAudio()
    task?.cancel()
    task = nil
  }

  private func pauseRecognition(reason: String) {
    guard !stopped else { return }
    teardownRecognitionTask()
    lastText = ""
    didFallbackMode = false
    emit(["type": "paused", "reason": reason])
  }

  private func resumeRecognition() {
    guard !stopped else { return }
    guard engineRunning, let rec = recognizer else { return }
    teardownRecognitionTask()
    lastText = ""
    didFallbackMode = false
    turnStartTime = Date()
    reqLock.lock()
    readyEmitted = false
    reqLock.unlock()
    startRecognitionTask(rec: rec, useOnDevice: preferOnDevice)
    // Audio engine is already warm and tapping; emit ready immediately
    emitReadyIfNeeded(warm: true)
  }

  private func startRecognitionTask(rec: SFSpeechRecognizer, useOnDevice: Bool) {
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.shouldReportPartialResults = true
    req.taskHint = .dictation
    if #available(macOS 13.0, *) {
      req.addsPunctuation = true
    }
    var usedOnDevice = false
    if #available(macOS 10.15, *), useOnDevice && rec.supportsOnDeviceRecognition {
      req.requiresOnDeviceRecognition = true
      usedOnDevice = true
    }

    reqLock.lock()
    self.onDeviceUsed = usedOnDevice
    self.request = req
    self.listening = true
    reqLock.unlock()

    task = rec.recognitionTask(with: req) { [weak self, weak rec] result, error in
      DispatchQueue.main.async {
        guard let self = self, self.currentRequest() === req else { return }
        if let result = result {
          let text = result.bestTranscription.formattedString
          if text != self.lastText {
            self.lastText = text
            self.emit(["type": "partial", "text": text])
          }
          if result.isFinal {
            self.emit(["type": "final", "text": text])
            if self.keepAlive {
              self.pauseRecognition(reason: "final")
            } else {
              self.cleanupAndExit(0)
            }
            return
          }
        }
        if let error = error {
          if self.stopped {
            self.cleanupAndExit(0)
            return
          }
          let nsErr = error as NSError
          // Transparently fall back between server and on-device recognition on non-silence errors before text arrives
          if !self.didFallbackMode && self.lastText.isEmpty
              && nsErr.code != 216 && nsErr.code != 1110,
             let rec = rec {
            let fallbackToOnDevice = !self.onDeviceUsed && self.onDeviceSupported
            let fallbackToServer = self.onDeviceUsed
            if fallbackToOnDevice || fallbackToServer {
              self.didFallbackMode = true
              self.task?.cancel()
              self.task = nil
              self.startRecognitionTask(rec: rec, useOnDevice: fallbackToOnDevice)
              return
            }
          }
          // 216 = request cancelled, 1110 = no speech detected (normal silence timeout)
          if nsErr.code == 216 || nsErr.code == 1110 {
            if !self.lastText.isEmpty {
              self.emit(["type": "final", "text": self.lastText])
            }
            if self.keepAlive {
              self.pauseRecognition(reason: "silence")
            } else {
              self.cleanupAndExit(0)
            }
            return
          }
          // 203 = transient speech server/retry error
          if nsErr.code == 203 && !self.lastText.isEmpty {
            self.emit(["type": "final", "text": self.lastText])
            if self.keepAlive {
              self.pauseRecognition(reason: "retry")
            } else {
              self.cleanupAndExit(0)
            }
            return
          }
          self.emitError("recognition_error", "[\(nsErr.domain):\(nsErr.code)] \(error.localizedDescription)")
          self.cleanupAndExit(1)
        }
      }
    }
  }

  private func beginRecognition() {
    guard !stopped else { return }
    let locale = Locale(identifier: localeId)
    guard let rec = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer() else {
      emitError("unavailable", "Speech recognizer unavailable for locale \(localeId)")
      flushAndExit(1)
    }
    guard rec.isAvailable else {
      emitError("unavailable", "Speech recognizer is currently unavailable")
      flushAndExit(1)
    }
    recognizer = rec
    if #available(macOS 10.15, *) {
      onDeviceSupported = rec.supportsOnDeviceRecognition
    }

    let inputNode = audioEngine.inputNode
    let recordingFormat = inputNode.outputFormat(forBus: 0)
    guard recordingFormat.sampleRate > 0 && recordingFormat.channelCount > 0 else {
      emitError("audio_error", "No valid audio input device found")
      flushAndExit(1)
    }

    localeOut = rec.locale.identifier
    sampleRateOut = Int(recordingFormat.sampleRate)
    channelsOut = Int(recordingFormat.channelCount)
    turnStartTime = startTime

    // Prefer server recognition for higher accuracy unless --on-device is set; fall back automatically on error
    startRecognitionTask(rec: rec, useOnDevice: preferOnDevice)

    inputNode.removeTap(onBus: 0)
    inputNode.installTap(onBus: 0, bufferSize: 1024, format: recordingFormat) { [weak self] buffer, _ in
      guard let self = self, !self.stopped else { return }
      guard self.isListening(), let req = self.currentRequest() else { return }
      req.append(buffer)
      self.emitReadyIfNeeded(warm: false)

      let now = Date().timeIntervalSince1970
      if now - self.lastLevelEmit >= 0.065 {
        self.lastLevelEmit = now
        let rms = Self.computeRms(buffer)
        self.emit(["type": "level", "rms": Double(String(format: "%.4f", rms)) ?? 0.0])
      }
    }

    audioEngine.prepare()
    do {
      try audioEngine.start()
      engineRunning = true
    } catch {
      emitError("audio_error", "Failed to start audio engine: \(error.localizedDescription)")
      cleanupAndExit(1)
      return
    }

    // Fallback: emit ready if no audio tap fires within 1.5s
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
      guard let self = self, !self.stopped, self.isListening() else { return }
      self.emitReadyIfNeeded(warm: false)
    }
  }

  func stopGracefully() {
    guard !stopped else { return }
    stopped = true
    engineRunning = false
    audioEngine.inputNode.removeTap(onBus: 0)
    if audioEngine.isRunning {
      audioEngine.stop()
    }
    currentRequest()?.endAudio()
    if !lastText.isEmpty {
      emit(["type": "final", "text": lastText])
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) { [weak self] in
      self?.cleanupAndExit(0)
    }
  }

  private func cleanupAndExit(_ code: Int32) {
    stopped = true
    engineRunning = false
    audioEngine.inputNode.removeTap(onBus: 0)
    if audioEngine.isRunning {
      audioEngine.stop()
    }
    teardownRecognitionTask()
    flushAndExit(code)
  }

  private static func computeRms(_ buffer: AVAudioPCMBuffer) -> Float {
    guard let channelData = buffer.floatChannelData?[0] else { return 0 }
    let frameLength = Int(buffer.frameLength)
    if frameLength <= 0 { return 0 }
    var sum: Float = 0
    for i in 0..<frameLength {
      let s = channelData[i]
      sum += s * s
    }
    return min(1.0, sqrt(sum / Float(frameLength)))
  }
}

var localeArg = "zh-CN"
var keepAliveArg = false
var preferOnDeviceArg = false
let args = CommandLine.arguments
if let idx = args.firstIndex(of: "--locale"), idx + 1 < args.count {
  localeArg = args[idx + 1]
}
if args.contains("--keep-alive") {
  keepAliveArg = true
}
if args.contains("--on-device") {
  preferOnDeviceArg = true
}

let runner = PanvoSpeechRunner(localeId: localeArg, keepAlive: keepAliveArg, preferOnDevice: preferOnDeviceArg)

signal(SIGTERM, SIG_IGN)
signal(SIGINT, SIG_IGN)
let termSrc = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termSrc.setEventHandler { runner.stopGracefully() }
termSrc.resume()
let intSrc = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
intSrc.setEventHandler { runner.stopGracefully() }
intSrc.resume()

runner.start()
RunLoop.main.run()
