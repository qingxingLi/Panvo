import Foundation
import AVFoundation
import Speech

// Panvo macOS Native Speech-to-Text Helper
// Streams NDJSON events to stdout:
//   {"type":"ready","locale":"zh-CN","sampleRate":48000,"channels":1,"onDeviceSupported":true,"onDeviceUsed":true,"firstAudioMs":410}
//   {"type":"partial","text":"..."}
//   {"type":"final","text":"..."}
//   {"type":"level","rms":0.12}
//   {"type":"error","code":"...","message":"..."}

final class PanvoSpeechRunner {
  private let localeId: String
  private let audioEngine = AVAudioEngine()
  private let emitQueue = DispatchQueue(label: "panvo.speech.emit")
  private let reqLock = NSLock()
  private let startTime = Date()
  private var recognizer: SFSpeechRecognizer?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var lastText: String = ""
  private var lastLevelEmit: TimeInterval = 0
  private var stopped = false
  private var onDeviceSupported = false
  private var onDeviceUsed = false
  private var didFallbackToServer = false
  private var readyEmitted = false

  init(localeId: String) {
    self.localeId = localeId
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

  private func emitReadyIfNeeded(locale: String, sampleRate: Int, channels: Int) {
    reqLock.lock()
    let shouldEmit = !readyEmitted
    if shouldEmit { readyEmitted = true }
    let usedOnDevice = onDeviceUsed
    reqLock.unlock()
    guard shouldEmit else { return }
    let firstAudioMs = Int(Date().timeIntervalSince(startTime) * 1000)
    emit([
      "type": "ready",
      "locale": locale,
      "sampleRate": sampleRate,
      "channels": channels,
      "onDeviceSupported": onDeviceSupported,
      "onDeviceUsed": usedOnDevice,
      "firstAudioMs": firstAudioMs,
    ])
  }

  func start() {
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
            self.cleanupAndExit(0)
            return
          }
        }
        if let error = error {
          if self.stopped {
            self.cleanupAndExit(0)
            return
          }
          let nsErr = error as NSError
          // If on-device recognition fails before producing any text, transparently fall back to server recognition
          if self.onDeviceUsed && !self.didFallbackToServer && self.lastText.isEmpty
              && nsErr.code != 216 && nsErr.code != 1110,
             let rec = rec {
            self.didFallbackToServer = true
            self.task?.cancel()
            self.task = nil
            self.startRecognitionTask(rec: rec, useOnDevice: false)
            return
          }
          // 216 = request cancelled, 1110 = no speech detected (normal silence timeout)
          if nsErr.code == 216 || nsErr.code == 1110 {
            if !self.lastText.isEmpty {
              self.emit(["type": "final", "text": self.lastText])
            }
            self.cleanupAndExit(0)
            return
          }
          // 203 = transient speech server/retry error
          if nsErr.code == 203 && !self.lastText.isEmpty {
            self.emit(["type": "final", "text": self.lastText])
            self.cleanupAndExit(0)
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

    let localeOut = rec.locale.identifier
    let sampleRateOut = Int(recordingFormat.sampleRate)
    let channelsOut = Int(recordingFormat.channelCount)

    // Start recognition task BEFORE starting audio engine so initial syllables are never lost
    startRecognitionTask(rec: rec, useOnDevice: true)

    inputNode.removeTap(onBus: 0)
    inputNode.installTap(onBus: 0, bufferSize: 1024, format: recordingFormat) { [weak self] buffer, _ in
      guard let self = self, !self.stopped else { return }
      self.currentRequest()?.append(buffer)
      self.emitReadyIfNeeded(locale: localeOut, sampleRate: sampleRateOut, channels: channelsOut)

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
    } catch {
      emitError("audio_error", "Failed to start audio engine: \(error.localizedDescription)")
      cleanupAndExit(1)
      return
    }

    // Fallback: emit ready if no audio tap fires within 1.5s
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
      guard let self = self, !self.stopped else { return }
      self.emitReadyIfNeeded(locale: localeOut, sampleRate: sampleRateOut, channels: channelsOut)
    }
  }

  func stopGracefully() {
    guard !stopped else { return }
    stopped = true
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
    audioEngine.inputNode.removeTap(onBus: 0)
    if audioEngine.isRunning {
      audioEngine.stop()
    }
    let activeReq = currentRequest()
    activeReq?.endAudio()
    reqLock.lock()
    request = nil
    reqLock.unlock()
    task?.cancel()
    task = nil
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
let args = CommandLine.arguments
if let idx = args.firstIndex(of: "--locale"), idx + 1 < args.count {
  localeArg = args[idx + 1]
}

let runner = PanvoSpeechRunner(localeId: localeArg)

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
