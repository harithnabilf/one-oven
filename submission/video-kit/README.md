# Video kit

The contest wants a video under 2 minutes with you explaining the project, "not AI generated". Here is the silent footage. You add your own voice.

1. Open `footage.mp4` and the reading version in `SCRIPT.md`.
2. Record your voice on your phone while the footage plays. One take is fine.
3. Send the file to this folder and run `./add-voice.sh my-voice.m4a`. On Windows, use Git Bash, or `add-voice.bat my-voice.m4a` for the basic case. You need [ffmpeg](https://ffmpeg.org/download.html).
4. Watch `submission/video.mp4` once, then upload it to YouTube as Public, with `captions.srt` as the English subtitles.

Options: `--offset 0.5` starts your voice later (`-0.5` earlier), `--camera face.mp4` puts your webcam in the bottom right corner (it covers a little of the page), `--captions` burns the captions into the picture.

If the site changes, film it again with `node submission/video-kit/record.mjs` (about 5 minutes) and `node submission/video-kit/stills.mjs`. The words and scene times are in `words.mjs`; run `node submission/video-kit/words.mjs` after you change them. The film shows the real site on local addresses. The recorder only holds back the four recipe sites' first replies, so that a viewer can read them; on the real page they come faster.
