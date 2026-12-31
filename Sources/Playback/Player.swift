import AppKit
import AVFoundation
import MediaPlayer

/// Files and recordings of the Internet Archive are played by AVPlayer,
/// everything else by the official players of YouTube and SoundCloud.
@MainActor
final class Player: NSObject {
    /// Used by automated checks, see Debug/Harness.swift.
    static var isMuted = false

    var onEvent: ([String: Any]) -> Void = { _ in }
    let youtube = EmbeddedPlayer(.youtube)
    let soundcloud = EmbeddedPlayer(.soundcloud)

    /// Plain stereo is spread around the listener as well.
    var isSpatial = true {
        didSet { player.currentItem?.allowedAudioSpatializationFormats = spatialFormats }
    }

    private let player = AVPlayer()
    private var embedded: EmbeddedPlayer?
    private var observers: [Any] = []
    private var itemObserver: NSKeyValueObservation?
    private var nowPlaying: [String: Any] = [:]

    var isEmbedded: Bool { embedded != nil }
    private var isPlaying: Bool { embedded?.isPlaying ?? (player.timeControlStatus != .paused) }
    private var spatialFormats: AVAudioSpatializationFormats { isSpatial ? .monoStereoAndMultichannel : [] }

    override init() {
        super.init()
        observePlayer()
        addRemoteCommands()
        for service in [youtube, soundcloud] {
            service.onEvent = { [weak self, weak service] event in
                guard let self, embedded === service else { return }
                onEvent(event)
            }
        }
    }

    func embedInto(_ view: NSView) {
        youtube.container = view
        soundcloud.container = view
    }

    // MARK: - Loading

    func load(_ url: URL, at time: Double, play: Bool) {
        embedded?.stop()
        embedded = nil
        player.isMuted = Self.isMuted

        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: url.isFileURL])
        let item = AVPlayerItem(asset: asset)
        item.allowedAudioSpatializationFormats = spatialFormats
        itemObserver = item.observe(\.status) { [weak self] item, _ in
            Task { @MainActor in self?.statusChanged(of: item) }
        }
        player.replaceCurrentItem(with: item)
        if time > 0 { move(to: time) }
        if play { player.play() }
    }

    func loadEmbedded(_ service: EmbeddedPlayer.Service, id: String, at time: Double, play: Bool) {
        player.pause()
        player.replaceCurrentItem(with: nil)
        let (next, other) = service == .youtube ? (youtube, soundcloud) : (soundcloud, youtube)
        if embedded !== next { other.close() }
        embedded = next
        next.load(id, at: time, play: play)
    }

    // MARK: - Controls

    func play() {
        if let embedded { embedded.play() } else { player.play() }
    }

    func pause() {
        if let embedded { embedded.pause() } else { player.pause() }
    }

    func toggle() {
        if isPlaying { pause() } else { play() }
    }

    func seek(to time: Double) {
        if let embedded {
            embedded.seek(to: time)
        } else {
            move(to: time) { [weak self] in self?.reportTime() }
        }
    }

    private func move(to time: Double, completion: @escaping @MainActor () -> Void = {}) {
        let target = CMTime(seconds: time, preferredTimescale: 48000)
        player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { _ in
            Task { @MainActor in completion() }
        }
    }

    /// The tap needs real sound. In automated checks it takes it away from the speakers instead.
    func didStartListening() {
        if Self.isMuted { embedded?.unmute() }
    }

    // MARK: - Events

    private func observePlayer() {
        let status = player.observe(\.timeControlStatus) { [weak self] _, _ in
            Task { @MainActor in self?.reportTime() }
        }
        let interval = CMTime(value: 1, timescale: 2)
        let timer = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reportTime() }
        }
        let end = NotificationCenter.default.addObserver(
            forName: AVPlayerItem.didPlayToEndTimeNotification, object: nil, queue: .main
        ) { [weak self] notification in
            let item = notification.object as AnyObject?
            MainActor.assumeIsolated {
                guard let self, item === self.player.currentItem else { return }
                self.onEvent(["event": "end"])
            }
        }
        observers = [status, timer, end]
    }

    private func reportTime() {
        guard !isEmbedded, let time = player.currentItem?.currentTime().seconds, time.isFinite else { return }
        let isRunning = player.timeControlStatus == .playing
        onEvent([
            "event": "time",
            "time": time,
            "clock": Date().timeIntervalSince1970 * 1000,
            "active": player.timeControlStatus != .paused,
            "running": isRunning,
        ])
        updateNowPlaying(time: time, isRunning: isRunning)
    }

    private func statusChanged(of item: AVPlayerItem) {
        guard item === player.currentItem else { return }
        switch item.status {
        case .readyToPlay:
            let length = item.duration.seconds
            onEvent(["event": "ready", "length": length.isFinite ? length : 0])
        case .failed:
            onEvent(["event": "fail", "reason": item.error?.localizedDescription ?? ""])
        default:
            break
        }
    }

    // MARK: - "Now Playing" of macOS: media keys, AirPods, Control Center

    private func addRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        func handle(_ command: MPRemoteCommand, _ action: @escaping (Player) -> Void) {
            command.addTarget { [weak self] _ in
                if let self { action(self) }
                return .success
            }
        }
        handle(center.playCommand) { $0.play() }
        handle(center.pauseCommand) { $0.pause() }
        handle(center.togglePlayPauseCommand) { $0.toggle() }
        handle(center.nextTrackCommand) { $0.onEvent(["event": "next"]) }
        handle(center.previousTrackCommand) { $0.onEvent(["event": "previous"]) }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            if let event = event as? MPChangePlaybackPositionCommandEvent { self?.seek(to: event.positionTime) }
            return .success
        }
    }

    func setNowPlaying(title: String, artist: String, album: String, length: Double, picture: Data?) {
        nowPlaying = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: artist,
            MPMediaItemPropertyAlbumTitle: album,
            MPMediaItemPropertyPlaybackDuration: length,
        ]
        if let image = picture.flatMap(NSImage.init(data:)) {
            nowPlaying[MPMediaItemPropertyArtwork] = Self.artwork(image)
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nowPlaying
    }

    /// macOS asks for the picture on a thread of its own.
    private nonisolated static func artwork(_ image: NSImage) -> MPMediaItemArtwork {
        MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    }

    private func updateNowPlaying(time: Double, isRunning: Bool) {
        guard !nowPlaying.isEmpty else { return }
        nowPlaying[MPNowPlayingInfoPropertyElapsedPlaybackTime] = time
        nowPlaying[MPNowPlayingInfoPropertyPlaybackRate] = isRunning ? 1.0 : 0.0
        let center = MPNowPlayingInfoCenter.default()
        center.nowPlayingInfo = nowPlaying
        center.playbackState = isRunning ? .playing : .paused
    }
}
