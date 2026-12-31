<div align="center">

<img src="docs/banner.webp" alt="LifeIsMusic: a music player for Mac with lyrics that move" width="100%">

<br><br>

[![Download](https://img.shields.io/badge/Download-LifeIsMusic.dmg-E6B64C?style=for-the-badge)](https://github.com/awsegtrews/LifeIsMusic/releases/latest/download/LifeIsMusic.dmg)

![macOS 26 or later](https://img.shields.io/badge/macOS-26%20or%20later-6f8ff0?style=flat-square)
![Apple silicon](https://img.shields.io/badge/Apple-silicon-a9bfae?style=flat-square)
![Swift](https://img.shields.io/badge/Swift-AppKit%20%2B%20WebGL-f07f5a?style=flat-square)
[![Release](https://img.shields.io/github/v/release/awsegtrews/LifeIsMusic?style=flat-square&color=e6b64c)](https://github.com/awsegtrews/LifeIsMusic/releases/latest)

</div>

LifeIsMusic finds almost any song, makes new mixes for you every day and shows the lyrics as moving type: every word gets its own font, place and trick at the moment it is sung. It is a 3 MB app without accounts, ads or a server of its own.

<img src="docs/demo.webp" alt="Lyrics jumping, turning in a circle and rising from the water in three styles" width="100%">

## Lyrics that move

Words act out what they mean. *Letter* is typed, *never* is crossed out, *sea* makes waves. The same line looks different every time it comes back.

<img src="docs/dust.webp" alt="Across The Sea by Weezer in the Dust style" width="100%">

<table>
<tr valign="top">
<td width="50%"><img src="docs/water.webp" alt="Across The Sea in the Water style"><br><b>Water</b><br>One word at a time comes up from the water and is reflected in it.</td>
<td width="50%"><img src="docs/graphite.webp" alt="Across The Sea in the Graphite style"><br><b>Graphite</b><br>Brushed metal, and the light follows the words.</td>
</tr>
</table>

The first picture is **Dust**, the default: a blurred cover with dust drifting through the light. Press <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd> to switch while a song is playing.

## What you get

<table>
<tr valign="top">
<td width="50%"><img src="docs/home.webp" alt="Home page"><br><b>A new mix every day</b><br>Thirty songs picked from what you play and like. It is waiting when you open the app.</td>
<td width="50%"><img src="docs/mixes.webp" alt="Mixes"><br><b>And many more mixes</b><br>New releases, discoveries, your genres and decades, similar artists, a mix for the gym and one for a quiet evening.</td>
</tr>
<tr valign="top">
<td><img src="docs/soundcloud.webp" alt="SoundCloud likes"><br><b>Your SoundCloud</b><br>Paste a link to your profile. Your likes become a list, and the mixes follow them.</td>
<td><img src="docs/search.webp" alt="Search"><br><b>Any song</b><br>One search field for the whole catalog, your own files and SoundCloud links.</td>
</tr>
<tr valign="top">
<td><img src="docs/archive.webp" alt="FLAC from the Internet Archive"><br><b>FLAC</b><br>Your own files, plus concerts and free albums from the Internet Archive, played without conversion.</td>
<td><img src="docs/settings.webp" alt="Settings"><br><b>English and Ukrainian</b><br>The app follows the language of your Mac, or the one you choose in Settings.</td>
</tr>
</table>

More details worth knowing:

- **The words stay in time.** Slowed and sped up versions, live recordings and videos with a long intro have different timing than the lyrics in the database. LifeIsMusic listens to its own sound and moves the words to where they are really sung.
- **Spatial audio in AirPods** for your files and FLAC from the archive, even when the recording is plain stereo.
- Media keys, Control Center and the lock screen control the music as usual.

## Install

<img src="docs/install.webp" alt="The disk image: drag LifeIsMusic to Applications" width="60%">

1. Download [LifeIsMusic.dmg](https://github.com/awsegtrews/LifeIsMusic/releases/latest/download/LifeIsMusic.dmg), open it and drag the app to Applications.
2. Open LifeIsMusic. macOS will say that it cannot check the developer. Click **Done**.
3. Go to **System Settings > Privacy & Security**, scroll down and click **Open Anyway**. This is needed only once.

You need a Mac with Apple silicon and macOS 26 or later.

> [!NOTE]
> The app is not notarized, because that takes a paid Apple developer account. If you would rather not trust a download, read the source and [build it yourself](#build). Each release lists the SHA-256 of its file.

## Connect SoundCloud

1. Open your profile on soundcloud.com or in the app.
2. Click **Share** and copy the link.
3. Paste it on the **SoundCloud** page of LifeIsMusic and click **Connect**.

There is no password to enter: the app reads the public list of your likes through the official SoundCloud widget. If your likes are private, make them public first. You can disconnect at any time in Settings.

## Tips

| Do this | To get this |
| --- | --- |
| <kbd>Space</kbd> | Play or pause |
| <kbd>←</kbd> <kbd>→</kbd> | Five seconds back or forward |
| <kbd>⌘</kbd> <kbd>←</kbd> or <kbd>⌘</kbd> <kbd>→</kbd> | Previous or next song |
| <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> | Dust, Water, Graphite |
| <kbd>[</kbd> <kbd>]</kbd> | Move the words by a tenth of a second. It is remembered for the song |
| <kbd>F</kbd> | Full screen |
| <kbd>⌘</kbd> <kbd>F</kbd> | Search |
| <kbd>⌘</kbd> <kbd>O</kbd> | Add songs or folders. Dropping them on the window works too |

## How it works

- **Where the music comes from.** Songs and charts are found in the public Deezer catalog. They are played by the official YouTube and SoundCloud players, which stay visible in the window. The first time, you choose the right video from the YouTube results, and the app remembers it. With your own free YouTube API key it chooses by itself.
- **FLAC.** Studio albums are not available for free in FLAC, so you will not find them here unless you own the files. The archive has concerts and music with a free license.
- **Lyrics.** Lines with their times come from [LRCLIB](https://lrclib.net), an open database. The time of every single word is found by comparing them with speech recognition of the recording.
- **Drawing.** Backgrounds are WebGL shaders, letters are drawn on a canvas on top of them. If a Mac cannot keep up, the resolution goes down before the motion does.
- **Privacy.** Speech recognition runs on your Mac. The app hears only itself, not the microphone, and what it hears is never saved. Your likes, history and settings stay in `~/Library/Application Support/LifeIsMusic`.
- **Space.** Songs are streamed, not stored. The cache keeps covers, lyrics and word times, and catalog answers never take more than 120 MB.

Known limits: a few videos and SoundCloud tracks do not allow playback in other apps. Songs that nobody has added to LRCLIB play without lyrics.

## Build

You need a Mac with Xcode (tested with 27.3). There are no other dependencies.

```
git clone https://github.com/awsegtrews/LifeIsMusic.git
cd LifeIsMusic
./build.sh --dmg
```

The result is `build/LifeIsMusic.app` and `build/LifeIsMusic.dmg`.

| Folder | What is inside |
| --- | --- |
| `Sources/App` | Window, menus, storage and the bridge between Swift and the interface |
| `Sources/Library` | Music folders, FLAC tags and covers |
| `Sources/Playback` | Files, spatial audio, the YouTube and SoundCloud players |
| `Sources/Listening` | Sound of the app, speech recognition, beats |
| `web/js/lyrics` | Everything you see while a song plays: layout, camera, words, shaders |
| `web/js/timing` | Finds when each word is sung |
| `web/js/player` | Queue, clock and getting lyrics ready |
| `web/js/pages` | Home, mixes, search, settings |
| `web/locales` | Texts. To add a language, copy `en.js` and translate it |
| `tools` | The disk image |

Found a bug or have an idea? [Open an issue](https://github.com/awsegtrews/LifeIsMusic/issues).

## License

[MIT](LICENSE)

<sub>LifeIsMusic is an independent project and is not affiliated with Apple, YouTube, SoundCloud, Deezer or the Internet Archive. "Across The Sea" and the cover of "Pinkerton" belong to Weezer and their label. The other artists and covers in the pictures are made up.</sub>
