<div align="center">

<img src="ui/icon.svg" alt="" width="88">

# Ripflow

Save songs, videos and podcasts from YouTube, Spotify links, SoundCloud and many other sites, and keep them in one library.

**[Website](https://droidware.github.io/Ripflow/)** · **[Download](https://github.com/Droidware/Ripflow/releases/latest)**

<img src="docs/song.webp" alt="A song in Ripflow, with its album cover, title, artist, album, year, track and genre filled in" width="840">

</div>

## What it does

**Downloading**

- **Takes links from many sites.** YouTube, SoundCloud, Bandcamp, the Internet Archive, direct links to files and [many more](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md). You can also just search for a song by its name.
- **Understands Spotify links** to songs, albums and playlists, and finds the same recordings on YouTube. [How that works](#how-do-i-save-songs-from-spotify-links)
- **Finds the song details for you.** Title, artist, album, year, track number, genre and cover are filled in and saved inside the MP3 or M4A. Pick another release, edit any field, or use a picture of your own as the cover.
- **Downloads video in any quality there is**, up to 4K and beyond, as MP4. Subtitles can be put inside the video, and saved as an .srt file too.
- **Saves only a part** of a song or video, if that's all you need.
- **Takes playlists, albums and many links at once.** Each song still gets its own details, and Ripflow can make a playlist from them.
- **Lets you stay in control.** Pause, resume and reorder downloads, limit their speed, and retry them from the history. The queue continues after a restart.
- **Remembers your favorite choices** as presets.

**Podcasts**

- **Finds and follows podcasts.** Search by name, or paste a link to Apple Podcasts or to a feed.
- **Downloads new episodes by itself** if you want. Long episodes continue where you stopped.

**Your library**

- **Adds what you already have.** Choose files or folders, or drop them into the window. They stay where they are.
- **Watches folders**, so that new songs and videos in them show up by themselves.
- **Makes playlists** of your own, with songs and videos from anywhere in the library.
- **Changes many at once.** Select several to set their album, artist, year, genre or cover, number the tracks, or fill in what is missing.
- **Converts** to MP3, M4A, Opus, OGG, FLAC, WAV, MP4 and MKV. The originals are never touched.
- **Works with network drives**, for your downloads and your library. If a drive is away for a while, nothing is lost from the library.

**Listening**

- **Sorts by artists and albums**, as a grid or a list. You can change the details of a song or video at any time.
- **Has a player** with a queue, shuffle and repeat. Click on it to see it in full.
- **Plays without gaps**, or blends songs into each other for up to 12 seconds.
- **Plays all songs equally loud** if you want. Your files stay as they are.
- **Has an equalizer** with 14 ready-made sounds, and one you can make yourself.
- **Keeps your favorites** and remembers what you played, and what you played most.
- **Keeps playing in the background** after you close the window, and can start with Windows.
- **Plays your Spotify** in a tab of its own: your playlists, liked songs and albums, and everything you search for. This needs Spotify Premium. [How to connect it](#how-do-i-connect-spotify)
- **Shows what you play on Discord**, if you turn that on. [How to set it up](#how-do-i-show-what-i-play-on-discord)
- **Looks the way you like.** It takes its colors from the artwork, and has eight themes besides light and dark, any accent color, and themes you make yourself.
- **Shows what uses your storage**, and removes what you don't need anymore.

Paste or drop a link anywhere in the window to start. Ripflow can also notice links to music and videos you copy, if you turn that on in the settings. Press `?` to see all keyboard shortcuts.

## Screenshots

**Start:** paste a link, or search for something

<img src="docs/start.webp" alt="The start page of Ripflow with one large field for links and searches" width="840">

**Library:** everything you saved, with the player at the bottom

<img src="docs/library.webp" alt="The Ripflow library with a grid of covers, in the colors of the song that is playing" width="840">

**Now playing:** the song in full, and what comes next

<img src="docs/playing.webp" alt="A large album cover with the player controls, next to the queue" width="840">

**Equalizer:** ready-made sounds, or one of your own

<img src="docs/equalizer.webp" alt="The equalizer in Ripflow with a row of ready-made sounds and ten sliders" width="840">

**Video:** choose the quality, subtitles and part you want

<img src="docs/video.webp" alt="A video in Ripflow with a choice of qualities and subtitles, and a part of it selected" width="840">

**Downloads:** pause, reorder or limit them

<img src="docs/downloads.webp" alt="Four downloads in Ripflow, two of them running, one waiting and one paused" width="840">

**Playlists:** in the order you like

<img src="docs/playlist.webp" alt="A playlist in Ripflow with its songs and a cover made of four others" width="840">

**Converter:** choose files and a format

<img src="docs/convert.webp" alt="Four songs in the converter with a choice of formats and qualities" width="840">

**Artists:** here in the light theme

<img src="docs/artist.webp" alt="The page of an artist in Ripflow with albums and buttons to play or shuffle" width="840">

**Themes:** pick one with any accent color, or make your own

<img src="docs/themes.webp" alt="The Ripflow settings with a choice of themes and accent colors" width="840">

## Getting started

**On Windows**, download `Ripflow.exe` from the [latest release](https://github.com/Droidware/Ripflow/releases/latest), put it in a folder of its own and open it. There is nothing else to install. Windows may warn you about an unknown publisher, because the file isn't signed. Choose **More info**, then **Run anyway**.

**On a Mac** with macOS 13.5 or newer, download `Ripflow-mac.zip` for an Apple chip or `Ripflow-mac-intel.zip` for an Intel chip from the [latest release](https://github.com/Droidware/Ripflow/releases/latest), open it and move Ripflow to your Applications folder. Please [report](https://github.com/Droidware/Ripflow/issues) anything that doesn't work. macOS blocks it the first time, because it isn't signed by a registered developer:

1. Open Ripflow, and close the warning.
2. Go to **System Settings**, then **Privacy & Security**, and scroll down.
3. Choose **Open Anyway** next to the message about Ripflow.

The first start takes a moment, because it downloads what is missing: [yt-dlp](https://github.com/yt-dlp/yt-dlp), which does the actual downloading, [ffmpeg](https://ffmpeg.org) and [Deno](https://deno.com). ffmpeg and Deno are only downloaded if you don't have them, and Node.js works in place of Deno. After that, Ripflow keeps itself up to date.

Closing the window quits Ripflow once any running downloads have finished. Turn on **Run in the background** in the settings to keep the music, downloads and podcasts going. You can then control it with the icon next to the clock, or in the menu bar on a Mac.

**To run it from the code**, you need [Node.js](https://nodejs.org) 22.12 or newer, and ffmpeg if you're on Linux. Download this project and run this in its folder:

```
npm install
npm start
```

### Build the app

```
npm run build
```

This creates `build/Ripflow.exe` on Windows, and `build/Ripflow.app` on a Mac, for the kind of chip that Mac has.

### Use it in the terminal

```
npm run cli
```

This version saves both the video and the song for each link. Lists and podcasts only work in the app.

## Questions

### How do I save songs from Spotify links?

Spotify protects its sound against copying, and Ripflow doesn't get around that. It reads what Spotify shows publicly: title, artist, album and cover. Then it looks for the same recording on YouTube and saves that one. This is right most of the time. For a single song you can see which video was chosen, and take another one. If nothing seems to be the same recording, Ripflow says so instead of saving the wrong song.

There is no need for a Spotify account for this. Private playlists don't work, and Spotify only shows the first 100 songs of a playlist. Podcasts from Spotify don't work either, but most of them can be found under **Podcasts**.

### How do I connect Spotify?

Open **Spotify** in Ripflow and follow the four steps there. They take a few minutes, and you do them once. You need Spotify Premium, and Windows or a Mac with an Apple chip.

1. Create an app on [Spotify's page for developers](https://developer.spotify.com/dashboard) with `http://127.0.0.1:8888/callback` as its redirect URI, and copy its client ID. Spotify wants everyone to use their own.
2. Sign in to Spotify in your browser. Ripflow never sees your password.
3. Create a key for [Soloist](https://developer.spotify.com/dashboard/soloist), Spotify's own player without a window. Ripflow downloads Soloist from Spotify, and the sound comes from there.
4. Choose **Ripflow** in the list of devices in the Spotify app.

Songs from Spotify are only played, never saved. The equalizer, crossfade, listening history and Discord are for your own library and don't apply to them. Ripflow isn't made or approved by Spotify. Its rules don't like apps that also play music from elsewhere, so it could end the access at some point.

To undo it, choose **Disconnect Spotify** in the menu of the tab. You can also remove the app in your Spotify account.

### How do I show what I play on Discord?

Turn on **Show what you play** in the settings, under **Discord**. Your profile then shows the title, artist and picture while a song plays. The Discord app has to be open on the same computer.

<details>
<summary><strong>Where are my files?</strong></summary>

In `Downloads/audio`, `Downloads/video` and `Downloads/podcasts`, next to the .exe or in the project folder. You can choose another folder in the settings. The library and settings are in `data`. The .exe unpacks the app into `app`, which you can delete while Ripflow is closed: it comes back at the next start.

On a Mac, your files are in `Ripflow` in your Downloads folder. The library and settings are in `~/Library/Application Support/Ripflow`.
</details>

<details>
<summary><strong>Can I change the file names?</strong></summary>

Yes, in the settings. Fields like `{artist}` and `{title}` are filled in for each download, and a `/` makes a folder. `{artist}/{album}/{track} {title}` gives you `Queen/A Night at the Opera/11 Bohemian Rhapsody.mp3`, for example. If a different file already has that name, the new one gets a number.

Songs can use `{title}`, `{artist}`, `{album}`, `{albumArtist}`, `{year}`, `{track}`, `{genre}` and `{id}`. Videos can use `{title}`, `{artist}`, `{id}` and `{resolution}`.
</details>

<details>
<summary><strong>MP3 or M4A?</strong></summary>

MP3 plays everywhere. M4A usually keeps the sound exactly as YouTube has it, without converting it again. For other formats, use **Convert** afterwards. That changes the format, but can't make a song sound better than it was.
</details>

<details>
<summary><strong>My video player can't open a video</strong></summary>

Choose 1080p or lower. Ripflow then prefers H.264, which plays almost everywhere. Higher qualities usually come in newer formats that some players don't support.
</details>

<details>
<summary><strong>A download failed</strong></summary>

Sites change often, above all YouTube. Ripflow checks for a newer yt-dlp and tries again by itself, once each time you run it. If it still fails, try again later from the history in **Downloads**.
</details>

<details>
<summary><strong>What is sent over the internet?</strong></summary>

Your links and searches go to the site they are for. Spotify links go to Spotify, and the title and artist of those songs to YouTube. Podcast searches go to Apple's public directory, and the feeds of podcasts you follow are read once an hour while Ripflow is open. The title and artist go to Apple's public music search to find the song details, which you can turn off in the settings. The app asks GitHub for new versions of Ripflow, which you can turn off too. yt-dlp, ffmpeg and Deno are downloaded from GitHub. Links you copy are only looked at if you turn that on, and never leave your computer. What you play goes to Discord only if you turn that on. If you connect Spotify, what you open, search for and play in that tab goes to Spotify, and its player is downloaded from there. Your sign-in stays on your computer. Your listening history stays on your computer. Ripflow itself runs only on your computer.
</details>

## Development

| Command | What it does |
| --- | --- |
| `npm start` | Runs the app |
| `npm test` | Runs the tests |
| `npm run build` | Builds the app for the system it runs on |

The app is plain JavaScript in [Electron](https://www.electronjs.org), without any runtime packages. `src` has the app and the downloads, `ui` has the window, `scripts` has the build and `docs` has the website.

### Publishing a release

Change the version with `npm version minor --no-git-tag-version` (or `major`, or `patch`), commit it and push to `main`. GitHub Actions tests it, builds it for Windows and both kinds of Mac and publishes the release. Pushes that don't change the version are only tested and built.

## License

[Apache License 2.0](LICENSE). The Onest font uses the [SIL Open Font License](ui/onest-license.txt).

Only download what you have the right to. The screenshots show music by [Kevin MacLeod](https://incompetech.com) and open films by [Blender](https://studio.blender.org/films/), both shared under Creative Commons Attribution licenses.
