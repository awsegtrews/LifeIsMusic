import CoreAudio
import Foundation

/// Gets the sound of the web players in this app. The sound stays in memory and is dropped after use.
final class SystemAudioTap: @unchecked Sendable {
    struct Recording: Sendable {
        let left: [Float]
        let right: [Float]
        let start: Double // seconds since 1970, when the first sample reached the ears
        let rate: Double
    }

    private static let maximumLength = 45.0 // seconds
    private static let minimumLength = 5.0
    private static let overlap = 1.5 // kept for the next excerpt, so that no word is cut in two

    private let queue = DispatchQueue(label: "tap")
    private var tap = AudioObjectID(kAudioObjectUnknown)
    private var device = AudioObjectID(kAudioObjectUnknown)
    private var callback: AudioDeviceIOProcID?

    private let lock = NSLock() // guards everything below
    private var rate = 48000.0
    private var left: [Float] = []
    private var right: [Float] = []
    private var end = 0.0

    // MARK: - Starting and stopping

    func start(muteSpeakers: Bool) throws {
        stop()
        let processes = Self.webPlayerProcesses()
        guard !processes.isEmpty else { throw UserFacingError("Nothing is playing yet") }

        let description = CATapDescription(stereoMixdownOfProcesses: processes)
        description.uuid = UUID()
        description.isPrivate = true
        description.name = "LifeIsMusic"
        description.muteBehavior = muteSpeakers ? .muted : .unmuted
        do {
            try check(AudioHardwareCreateProcessTap(description, &tap))
            let format: AudioStreamBasicDescription = try tap.property(kAudioTapPropertyFormat)
            lock.withLock { rate = format.mSampleRate }

            let settings: [String: Any] = [
                kAudioAggregateDeviceNameKey: "LifeIsMusic",
                kAudioAggregateDeviceUIDKey: UUID().uuidString,
                kAudioAggregateDeviceIsPrivateKey: true,
                kAudioAggregateDeviceIsStackedKey: false,
                kAudioAggregateDeviceTapAutoStartKey: true,
                kAudioAggregateDeviceTapListKey: [
                    [kAudioSubTapUIDKey: description.uuid.uuidString, kAudioSubTapDriftCompensationKey: true],
                ],
            ]
            try check(AudioHardwareCreateAggregateDevice(settings as CFDictionary, &device))
            let channels = max(1, Int(format.mChannelsPerFrame))
            try check(AudioDeviceCreateIOProcIDWithBlock(&callback, device, queue) { [weak self] _, input, time, _, _ in
                self?.append(input, channels: channels, hostTime: time.pointee.mHostTime)
            })
            try check(AudioDeviceStart(device, callback))
        } catch {
            stop()
            throw error
        }
    }

    func stop() {
        if device != kAudioObjectUnknown {
            if let callback {
                AudioDeviceStop(device, callback)
                AudioDeviceDestroyIOProcID(device, callback)
            }
            AudioHardwareDestroyAggregateDevice(device)
        }
        if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap) }
        callback = nil
        device = AudioObjectID(kAudioObjectUnknown)
        tap = AudioObjectID(kAudioObjectUnknown)
        lock.withLock {
            left = []
            right = []
        }
    }

    private func check(_ status: OSStatus) throws {
        guard status == noErr else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }

    // MARK: - Sound

    private func append(_ input: UnsafePointer<AudioBufferList>, channels: Int, hostTime: UInt64) {
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
        guard let first = buffers.first, let data = first.mData else { return }
        let samples = data.assumingMemoryBound(to: Float.self)
        let count = Int(first.mDataByteSize) / MemoryLayout<Float>.size

        lock.lock()
        defer { lock.unlock() }
        var frames = count
        if buffers.count > 1, let second = buffers[1].mData {
            left.append(contentsOf: UnsafeBufferPointer(start: samples, count: count))
            right.append(contentsOf: UnsafeBufferPointer(start: second.assumingMemoryBound(to: Float.self), count: count))
        } else {
            frames = count / channels
            for i in stride(from: 0, to: frames * channels, by: channels) {
                left.append(samples[i])
                right.append(samples[i + (channels > 1 ? 1 : 0)])
            }
        }

        let now = mach_absolute_time()
        let age = now > hostTime ? Double(AudioConvertHostTimeToNanos(now - hostTime)) / 1e9 : 0
        end = Date().timeIntervalSince1970 - age + Double(frames) / rate
        let surplus = left.count - Int(rate * Self.maximumLength)
        if surplus > 0 {
            left.removeFirst(surplus)
            right.removeFirst(surplus)
        }
    }

    /// Everything new since the last call, or nil if it is too short.
    func take() -> Recording? {
        lock.lock()
        defer { lock.unlock() }
        let length = Double(left.count) / rate
        guard length > Self.minimumLength else { return nil }
        let recording = Recording(
            left: left, right: right, start: end - length + Self.outputLatency(), rate: rate)
        let kept = Int(rate * Self.overlap)
        left = Array(left.suffix(kept))
        right = Array(right.suffix(kept))
        return recording
    }

    /// How long the sound travels to the ears. With AirPods it is about 0.16 seconds.
    private static func outputLatency() -> Double {
        let output = kAudioObjectPropertyScopeOutput
        let system = AudioObjectID(kAudioObjectSystemObject)
        guard let device: AudioObjectID = try? system.property(kAudioHardwarePropertyDefaultOutputDevice),
              device != kAudioObjectUnknown
        else { return 0 }
        let parts = [kAudioDevicePropertyLatency, kAudioDevicePropertySafetyOffset, kAudioDevicePropertyBufferFrameSize]
        var frames = parts.reduce(UInt32(0)) { $0 + ((try? device.property($1, scope: output)) ?? 0) }
        if let stream: AudioObjectID = try? device.property(kAudioDevicePropertyStreams, scope: output) {
            frames += (try? stream.property(kAudioStreamPropertyLatency)) ?? 0
        }
        let rate: Double = (try? device.property(kAudioDevicePropertyNominalSampleRate)) ?? 48000
        return min(1, Double(frames) / max(8000, rate))
    }

    // MARK: - Processes

    /// Web pages play sound in processes of WebKit. Only those that belong to this app are used.
    private static func webPlayerProcesses() -> [AudioObjectID] {
        typealias ResponsibleProcess = @convention(c) (pid_t) -> pid_t
        let anyLibrary = UnsafeMutableRawPointer(bitPattern: -2) // RTLD_DEFAULT
        guard let symbol = dlsym(anyLibrary, "responsibility_get_pid_responsible_for_pid") else { return [] }
        let responsibleProcess = unsafeBitCast(symbol, to: ResponsibleProcess.self)
        let ownProcess = getpid()

        let system = AudioObjectID(kAudioObjectSystemObject)
        return system.objects(kAudioHardwarePropertyProcessObjectList).filter { object in
            guard let process: pid_t = try? object.property(kAudioProcessPropertyPID) else { return false }
            return process != ownProcess && responsibleProcess(process) == ownProcess
        }
    }
}

private extension AudioObjectID {
    func property<Value: BitwiseCopyable>(
        _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
    ) throws -> Value {
        var address = AudioObjectPropertyAddress(
            mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
        var size = UInt32(MemoryLayout<Value>.size)
        return try withUnsafeTemporaryAllocation(of: Value.self, capacity: 1) { value in
            let status = AudioObjectGetPropertyData(self, &address, 0, nil, &size, value.baseAddress!)
            guard status == noErr, size > 0 else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
            return value[0]
        }
    }

    func objects(_ selector: AudioObjectPropertySelector) -> [AudioObjectID] {
        var address = AudioObjectPropertyAddress(
            mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(self, &address, 0, nil, &size) == noErr, size > 0 else { return [] }
        var objects = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(self, &address, 0, nil, &size, &objects) == noErr else { return [] }
        return objects
    }
}
