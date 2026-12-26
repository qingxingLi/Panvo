import Foundation
import AVFoundation
import Speech

// Panvo macOS Native Speech-to-Text Helper
// Streams NDJSON events to stdout:
//   {"type":"ready","locale":"zh-CN","sampleRate":48000,"channels":1,"onDeviceSupported":true}
//   {"type":"partial","text":"..."}
//   {"type":"final","text":"..."}
//   {"type":"level","rms":0.12}
//   {"type":"error","code":"...","message":"..."}

final class PanvoSpeechRunner {
  private let localeId: String
  private let audioEngine = AVAudioEngine()
  private var recognizer: SFSpeechRecognizer?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var lastText: String = ""
  private var lastLevelEmit: TimeInterval = 0
  private var stopped = false

  init(localeId: String) {
    self.localeId = localeId
  }

  private func emit(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
          let line = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
    fflush(stdout)
  }

  private func emitError(_ code: String, _ message: String) {
    emit(["type": "error", "code": code, "message": message])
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
          exit(1)
        case .restricted:
          self.emitError("restricted", "Speech recognition is restricted on this device")
          exit(1)
        case .notDetermined:
          self.emitError("not_authorized", "Speech recognition authorization not determined")
          exit(1)
        @unknown default:
          self.emitError("not_authorized", "Unknown speech authorization status")
          exit(1)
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
            exit(1)
          }
        }
      }
    case .denied, .restricted:
      emitError("mic_denied", "Microphone permission denied or restricted")
      exit(1)
    @unknown default:
      emitError("mic_denied", "Unknown microphone authorization status")
      exit(1)
    }
  }

  private func beginRecognition() {
    guard !stopped else { return }
    let locale = Locale(identifier: localeId)
    guard let rec = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer() else {
      emitError("unavailable", "Speech recognizer unavailable for locale \(localeId)")
      exit(1)
    }
    guard rec.isAvailable else {
      emitError("unavailable", "Speech recognizer is currently unavailable")
      exit(1)
    }
    recognizer = rec

    let req = SFSpeechAudioBufferRecognitionRequest()
    req.shouldReportPartialResults = true
    req.taskHint = .dictation
    if #available(macOS 13.0, *) {
      req.addsPunctuation = true
    }
    request = req

    let inputNode = audioEngine.inputNode
    let recordingFormat = inputNode.outputFormat(forBus: 0)
    guard recordingFormat.sampleRate > 0 && recordingFormat.channelCount > 0 else {
      emitError("audio_error", "No valid audio input device found")
      exit(1)
    }

    // Start recognition task BEFORE starting audio engine so initial syllables are never lost
    task = rec.recognitionTask(with: req) { [weak self] result, error in
      DispatchQueue.main.async {
        guard let self = self else { return }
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

    inputNode.removeTap(onBus: 0)
    inputNode.installTap(onBus: 0, bufferSize: 4096, format: recordingFormat) { [weak self, weak req] buffer, _ in
      guard let self = self, !self.stopped else { return }
      req?.append(buffer)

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

    var onDeviceSupported = false
    if #available(macOS 10.15, *) {
      onDeviceSupported = rec.supportsOnDeviceRecognition
    }
    emit([
      "type": "ready",
      "locale": rec.locale.identifier,
      "sampleRate": Int(recordingFormat.sampleRate),
      "channels": Int(recordingFormat.channelCount),
      "onDeviceSupported": onDeviceSupported,
    ])
  }

  func stopGracefully() {
    guard !stopped else { return }
    stopped = true
    audioEngine.inputNode.removeTap(onBus: 0)
    if audioEngine.isRunning {
      audioEngine.stop()
    }
    request?.endAudio()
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
    request?.endAudio()
    task?.cancel()
    task = nil
    request = nil
    exit(code)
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
