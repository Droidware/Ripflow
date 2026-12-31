<div align="center">

<img src="ui/icon.svg" alt="" width="88">

# Ripflow

Save YouTube videos and songs, with proper tags and cover art.

<img src="docs/song.webp" alt="A song in Ripflow, with its album cover, title, artist, album, year, track and genre filled in" width="840">

</div>

## What it does

- **Finds the song details for you.** Title, artist, album, year, track number, genre and cover are filled in automatically. Pick another release or edit any field, and it's all saved inside the MP3 or M4A.
- **Downloads video in any quality YouTube has**, up to 4K and beyond, as MP4.
- **Keeps a library** of everything you saved, with search and a built-in player.
- **Stays out of your way.** Paste or drop a link anywhere in the window. Two downloads run at once and the rest wait in line.

## Screenshots

**Video:** choose a quality and watch the progress

<img src="docs/video.webp" alt="A video in Ripflow with a choice of qualities, and a download at 40 percent" width="840">

**Library:** search and play what you saved, here in the light appearance

<img src="docs/library.webp" alt="The Ripflow library with covers of songs and videos, and the player at the bottom" width="840">

**Start:** just a place for your link

<img src="docs/home.webp" alt="The Ripflow start screen with one field for a YouTube link" width="840">

## Getting started

You need two things:

- [Node.js](https://nodejs.org) 22 or newer
- [ffmpeg](https://ffmpeg.org) on your PATH. On Windows: `winget install Gyan.FFmpeg`

**On Windows**, download `Ripflow.exe` from the [latest release](https://github.com/Droidware/ytdl-v2/releases/latest), put it in a folder of its own and open it. Windows may warn you about an unknown publisher, because the file isn't signed. Choose **More info**, then **Run anyway**.

**To run it from the code**, download this project and run this in its folder:

```
npm start
```

There is no `npm install` step. The first start takes a moment, because it downloads [yt-dlp](https://github.com/yt-dlp/yt-dlp), which does the actual downloading.

Ripflow opens in its own window using Edge or Chrome on Windows, and in your default browser everywhere else. Closing the window quits it once any running downloads have finished.

### Build a Windows .exe

```
npm install
npm run build
```

This creates `build/Ripflow.exe`. Computers that run it still need ffmpeg, and Node.js or [Deno](https://deno.com).

### Use it in the terminal

```
npm run cli
```

This version saves both the video and the song for each link.

## Questions

<details>
<summary><strong>Where are my files?</strong></summary>

In `Downloads/audio` and `Downloads/video`, next to the .exe or in the project folder. You can choose another folder in the settings. The library and settings are in `data`.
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

Your links go to YouTube. The title and artist go to Apple's public music search to find the song details, which you can turn off in the settings. Ripflow itself runs only on your computer.
</details>

## Development

| Command | What it does |
| --- | --- |
| `npm start` | Runs the app |
| `npm test` | Runs the tests |
| `npm run build` | Builds `build/Ripflow.exe` |

The app is plain JavaScript without any runtime packages. `src` has the local server and downloads, `ui` has the window and `scripts` has the build.

### Publishing a release

Change the version with `npm version minor --no-git-tag-version` (or `major`, or `patch`), commit it and push to `main`. GitHub Actions tests it, builds the .exe and publishes the release. Pushes that don't change the version are only tested and built.

## License

[Apache License 2.0](LICENSE). The Onest font uses the [SIL Open Font License](ui/onest-license.txt).

Only download what you have the right to. The screenshots show music by [Kevin MacLeod](https://incompetech.com) and open films by [Blender](https://studio.blender.org/films/), both shared under Creative Commons Attribution licenses.
