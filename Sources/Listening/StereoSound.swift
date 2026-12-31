import AVFoundation
import Accelerate

/// Sound at 16 kHz, the rate speech recognition works with.
struct StereoSound: Sendable {
    static let rate = 16000.0

    var left: [Float]
    var right: [Float]

    init(left: [Float], right: [Float]) {
        self.left = left
        self.right = right
    }

    /// Converts a file in small pieces, so that a long song does not fill the memory.
    init(contentsOf url: URL) throws {
        let file = try AVAudioFile(forReading: url)
        let source = file.processingFormat
        let channels = min(2, source.channelCount)
        guard let target = AVAudioFormat(
            commonFormat: .pcmFormatFloat32, sampleRate: Self.rate, channels: channels, interleaved: false),
            let converter = AVAudioConverter(from: source, to: target),
            let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: 65536),
            let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: 32768)
        else { throw CocoaError(.fileReadCorruptFile) }

        left = []
        right = []
        var readError: Error?
        while true {
            var conversionError: NSError?
            output.frameLength = 0
            let status = converter.convert(to: output, error: &conversionError) { _, inputStatus in
                input.frameLength = 0
                if file.framePosition < file.length {
                    do { try file.read(into: input) } catch { readError = error }
                }
                inputStatus.pointee = input.frameLength == 0 ? .endOfStream : .haveData
                return input.frameLength == 0 ? nil : input
            }
            if let error = conversionError ?? readError { throw error }
            let samples = output.floatChannelData!
            let count = Int(output.frameLength)
            left.append(contentsOf: UnsafeBufferPointer(start: samples[0], count: count))
            right.append(contentsOf: UnsafeBufferPointer(start: samples[channels > 1 ? 1 : 0], count: count))
            if status == .endOfStream || status == .error { break }
        }
    }

    /// Plays the sound faster or slower, the pitch changes with it.
    func atSpeed(_ speed: Double) throws -> StereoSound {
        guard speed != 1 else { return self }
        return try StereoSound(
            left: Self.resample(left, from: Self.rate * speed), right: Self.resample(right, from: Self.rate * speed))
    }

    static func resample(_ samples: [Float], from rate: Double) throws -> [Float] {
        let capacity = AVAudioFrameCount(Double(samples.count) * Self.rate / rate) + 1024
        guard let source = AVAudioFormat(
            commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false),
            let target = AVAudioFormat(
                commonFormat: .pcmFormatFloat32, sampleRate: Self.rate, channels: 1, interleaved: false),
            let converter = AVAudioConverter(from: source, to: target),
            let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: AVAudioFrameCount(samples.count)),
            let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity)
        else { throw CocoaError(.featureUnsupported) }

        input.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer {
            input.floatChannelData![0].update(from: $0.baseAddress!, count: samples.count)
        }
        nonisolated(unsafe) let buffer = input
        nonisolated(unsafe) var isGiven = false
        var error: NSError?
        converter.convert(to: output, error: &error) { _, status in
            status.pointee = isGiven ? .endOfStream : .haveData
            defer { isGiven = true }
            return isGiven ? nil : buffer
        }
        if let error { throw error }
        return Array(UnsafeBufferPointer(start: output.floatChannelData![0], count: Int(output.frameLength)))
    }

    // MARK: - Beats

    /// Strength of the bass drum 60 times a second, from 0 to 99.
    func beats() -> [UInt8] {
        let size = 1024
        let step = Self.rate / 60
        let count = Int(Double(left.count) / step)
        guard count > 60, let transform = try? Self.fourier(size, .forward) else { return [] }
        let window = Self.window(size)
        let imaginary = [Float](repeating: 0, count: size)
        var real = imaginary
        var outReal = imaginary
        var outImaginary = imaginary

        var energy = [Float](repeating: 0, count: count)
        for i in 0..<count {
            let start = Int(Double(i) * step) - size / 2
            for j in 0..<size {
                let k = start + j
                real[j] = left.indices.contains(k) ? (left[k] + right[k]) * 0.5 * window[j] : 0
            }
            transform.transform(
                inputReal: real, inputImaginary: imaginary, outputReal: &outReal, outputImaginary: &outImaginary)
            // 47 to 110 Hz
            let power = (3...7).reduce(Float(0)) {
                $0 + outReal[$1] * outReal[$1] + outImaginary[$1] * outImaginary[$1]
            }
            energy[i] = sqrt(power)
        }

        // Compared with the loudest beat two seconds around, so quiet parts move as well.
        let loudest = energy.max() ?? 1
        return energy.indices.map { i in
            let nearby = energy[max(0, i - 120)..<min(count, i + 120)]
            let reference = max(vDSP.maximum(nearby), loudest * 0.12)
            return UInt8(min(99, max(0, powf(energy[i] / reference, 0.75) * 99)))
        }
    }

    // MARK: - Making the voice clearer

    var mono: [Float] {
        vDSP.multiply(0.5, vDSP.add(left, right))
    }

    /// Only the frequencies of a voice, 180 to 5000 Hz.
    func voiceBand() -> [Float] {
        var samples = mono
        Self.filter(&samples, cutoff: 180, isHighPass: true)
        Self.filter(&samples, cutoff: 5000, isHighPass: false)
        return Self.evenOut(samples)
    }

    /// Singers are usually in the middle, so only what is the same on both sides is kept.
    func center() -> [Float] {
        let size = 1024
        let hop = 256
        let voiceBins = 9...420
        guard let forward = try? Self.fourier(size, .forward), let inverse = try? Self.fourier(size, .inverse) else {
            return mono
        }
        let window = Self.window(size)
        let zeros = [Float](repeating: 0, count: size)
        var (a, b, re, im, x, y) = (zeros, zeros, zeros, zeros, zeros, zeros)
        var result = [Float](repeating: 0, count: left.count + size)

        var start = 0
        while start + size <= left.count {
            // Left goes in as the real part and right as the imaginary one: one transform for both.
            for j in 0..<size {
                a[j] = left[start + j] * window[j]
                b[j] = right[start + j] * window[j]
            }
            forward.transform(inputReal: a, inputImaginary: b, outputReal: &re, outputImaginary: &im)
            for k in 0..<size {
                let mirror = (size - k) & (size - 1)
                guard voiceBins.contains(min(k, mirror)) else {
                    x[k] = 0
                    y[k] = 0
                    continue
                }
                let leftRe = (re[k] + re[mirror]) / 2
                let leftIm = (im[k] - im[mirror]) / 2
                let rightRe = (im[k] + im[mirror]) / 2
                let rightIm = (re[mirror] - re[k]) / 2
                let difference = hypotf(leftRe - rightRe, leftIm - rightIm)
                let sum = hypotf(leftRe, leftIm) + hypotf(rightRe, rightIm) + 1e-9
                let share = powf(max(0, 1 - difference / sum), 2.5)
                x[k] = (leftRe + rightRe) / 2 * share
                y[k] = (leftIm + rightIm) / 2 * share
            }
            inverse.transform(inputReal: x, inputImaginary: y, outputReal: &re, outputImaginary: &im)
            for j in 0..<size { result[start + j] += re[j] * window[j] / Float(size) / 1.5 }
            start += hop
        }
        result.removeLast(size)
        return Self.evenOut(result)
    }

    /// Turns loud parts down, so that quiet singing is heard better.
    private static func evenOut(_ samples: [Float]) -> [Float] {
        let threshold: Float = 0.063
        var level: Float = 0
        var result = samples
        for i in samples.indices {
            let value = abs(samples[i])
            level += (value - level) * (value > level ? 0.0125 : 0.0008)
            if level > threshold { result[i] = samples[i] * powf(level / threshold, -0.75) }
        }
        let peak = max(vDSP.maximumMagnitude(result), 1e-4)
        return vDSP.multiply(min(12, 0.85 / peak), result)
    }

    /// Butterworth filter of the second order.
    private static func filter(_ samples: inout [Float], cutoff: Double, isHighPass: Bool) {
        let angle = 2 * Double.pi * cutoff / rate
        let cosine = cos(angle)
        let alpha = sin(angle) / 1.41421
        let scale = 1 + alpha
        let gain = isHighPass ? (1 + cosine) / 2 : (1 - cosine) / 2
        let b0 = Float(gain / scale)
        let b1 = Float((isHighPass ? -2 : 2) * gain / scale)
        let a1 = Float(-2 * cosine / scale)
        let a2 = Float((1 - alpha) / scale)
        var s1: Float = 0
        var s2: Float = 0
        for i in samples.indices {
            let input = samples[i]
            let output = b0 * input + s1
            s1 = b1 * input - a1 * output + s2
            s2 = b0 * input - a2 * output
            samples[i] = output
        }
    }

    private static func fourier(
        _ size: Int, _ direction: vDSP.FourierTransformDirection
    ) throws -> vDSP.DiscreteFourierTransform<Float> {
        try vDSP.DiscreteFourierTransform(
            count: size, direction: direction, transformType: .complexComplex, ofType: Float.self)
    }

    private static func window(_ size: Int) -> [Float] {
        vDSP.window(ofType: Float.self, usingSequence: .hanningDenormalized, count: size, isHalfWindow: false)
    }
}
