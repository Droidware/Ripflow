<div align="center">

<img src="ui/icon.svg" alt="" width="88">

# Ripflow

Save YouTube videos and songs, with proper tags and cover art.

<img src="docs/song.webp" alt="A song in Ripflow, with its album cover, title, artist, album, year, track and genre filled in" width="840">

</div>

## What it does

- **Finds the song details for you.** Title, artist, album, year, track number, genre and cover are filled in automatically. Pick another release or edit any field, and it's all saved inside the MP3 or M4A.
- **Downloads video in any quality YouTube has**, up to 4K and beyond, as MP4.
- **Takes playlists and many links at once.** Pick what you want from the list, and each song still gets its own details.
- **Keeps a library** of everything you saved, with search and a built-in player. It tells you when you already have something.
- **Stays out of your way.** Paste or drop a link anywhere in the window. Two downloads run at once and the rest wait in line. You get a notification when they are done.

## Screenshots

**Video:** choose a quality and watch the progress

<img src="docs/video.webp" alt="A video in Ripflow with a choice of qualities, and a download at 40 percent" width="840">

**Library:** search and play what you saved, here in the light appearance

<img src="docs/library.webp" alt="The Ripflow library with covers of songs and videos, and the player at the bottom" width="840">

**Start:** just a place for your link

<img src="docs/home.webp" alt="The Ripflow start screen with one field for a YouTube link" width="840">

## Getting started

**On Windows**, download `Ripflow.exe` from the [latest release](https://github.com/Droidware/Ripflow/releases/latest), put it in a folder of its own and open it. There is nothing else to install. Windows may warn you about an unknown publisher, because the file isn't signed. Choose **More info**, then **Run anyway**.

**On a Mac** with an Apple chip and macOS 13.5 or newer, download `Ripflow-mac.zip` from the [latest release](https://github.com/Droidware/Ripflow/releases/latest), open it and move Ripflow to your Applications folder. The Mac version is new, so please [report](https://github.com/Droidware/Ripflow/issues) anything that doesn't work. macOS blocks it the first time, because it isn't signed by a registered developer:

1. Open Ripflow, and close the warning.
2. Go to **System Settings**, then **Privacy & Security**, and scroll down.
3. Choose **Open Anyway** next to the message about Ripflow.

The first start takes a moment, because it downloads what is missing: [yt-dlp](https://github.com/yt-dlp/yt-dlp), which does the actual downloading, [ffmpeg](https://ffmpeg.org) and [Deno](https://deno.com). ffmpeg and Node.js or Deno are only downloaded if you don't have them. After that, Ripflow keeps itself up to date.

**To run it from the code**, you need [Node.js](https://nodejs.org) 22 or newer, and ffmpeg if you're on Linux. Download this project and run this in its folder:

```
npm start
```

There is no `npm install` step.

Ripflow opens in its own window using Edge or Chrome on Windows, and Chrome, Edge or Brave on a Mac. Without those it opens in your default browser. Closing the window quits it once any running downloads have finished. On Windows it has an icon next to the clock, and you can choose in the settings to keep it running there.

### Build the app

```
npm install
npm run build
```

This creates `build/Ripflow.exe` on Windows, and `build/Ripflow.app` on a Mac.

### Use it in the terminal

```
npm run cli
```

This version saves both the video and the song for each link.

## Questions

<details>
<summary><strong>Where are my files?</strong></summary>

In `Downloads/audio` and `Downloads/video`, next to the .exe or in the project folder. You can choose another folder in the settings. The library and settings are in `data`.

On a Mac, your files are in `Ripflow` in your Downloads folder. The library and settings are in `~/Library/Application Support/Ripflow`.
</details>

<details>
<summary><strong>Can I change the file names?</strong></summary>

Yes, in the settings. Fields like `{artist}` and `{title}` are filled in for each download, and a `/` makes a folder. `{artist}/{album}/{track} {title}` gives you `Queen/A Night at the Opera/11 Bohemian Rhapsody.mp3`, for example. If a different file already has that name, the new one gets a number.

Songs can use `{title}`, `{artist}`, `{album}`, `{albumArtist}`, `{year}`, `{track}`, `{genre}` and `{id}`. Videos can use `{title}`, `{artist}`, `{id}` and `{resolution}`.
</details>

<details>
<summary><strong>MP3 or M4A?</strong></summary>

MP3 plays everywhere. M4A usually keeps the sound exactly as YouTube has it, without converting it again.
</details>

<details>
<summary><strong>My video player can't open a video</strong></summary>

Choose 1080p or lower. Ripflow then prefers H.264, which plays almost everywhere. Higher qualities usually come in newer formats that some players don't support.
</details>

<details>
<summary><strong>A download failed</strong></summary>

YouTube changes often. Ripflow checks for a newer yt-dlp and tries again by itself, once each time you run it. If it still fails, restart Ripflow and try again later.
</details>

<details>
<summary><strong>What is sent over the internet?</strong></summary>

Your links go to YouTube. The title and artist go to Apple's public music search to find the song details, which you can turn off in the settings. The app asks GitHub for new versions of Ripflow, which you can turn off too. yt-dlp, ffmpeg and Deno are downloaded from GitHub. Ripflow itself runs only on your computer.
</details>

## Development

| Command | What it does |
| --- | --- |
| `npm start` | Runs the app |
| `npm test` | Runs the tests |
| `npm run build` | Builds the app for the system it runs on |

The app is plain JavaScript without any runtime packages. `src` has the local server and downloads, `ui` has the window and `scripts` has the build.

### Publishing a release

Change the version with `npm version minor --no-git-tag-version` (or `major`, or `patch`), commit it and push to `main`. GitHub Actions tests it, builds it for Windows and Mac and publishes the release. Pushes that don't change the version are only tested and built.

## License

[Apache License 2.0](LICENSE). The Onest font uses the [SIL Open Font License](ui/onest-license.txt).

Only download what you have the right to. The screenshots show music by [Kevin MacLeod](https://incompetech.com) and open films by [Blender](https://studio.blender.org/films/), both shared under Creative Commons Attribution licenses.
