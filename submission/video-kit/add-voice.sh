#!/usr/bin/env bash
# Lays your recorded voice over the silent footage and writes submission/video.mp4.
#
#   ./add-voice.sh my-voice.m4a
#   ./add-voice.sh my-voice.m4a --offset 0.5        start the voice half a second later (-0.5: earlier)
#   ./add-voice.sh my-voice.m4a --camera face.mp4   show your webcam in the corner
#   ./add-voice.sh --camera face.mp4                use the webcam's own sound as the voice
#   ./add-voice.sh my-voice.m4a --captions          burn captions.srt into the picture
#
# Works on macOS, Linux and Git Bash. It only needs ffmpeg.
set -euo pipefail

MOST_SECONDS=119.9   # the contest limit is under 2 minutes
MOST_BYTES=9000000
MOST_HOLD=4          # how long the last picture may stay for a long voice

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
start_folder="$PWD"
footage="$here/footage.mp4"
out="$here/../video.mp4"
voice="" camera="" offset="0" captions=""

stop() { echo "STOPPED: $*" >&2; exit 1; }
usage() { sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }
full() { case "$1" in /*|[A-Za-z]:*) echo "$1" ;; *) echo "$start_folder/$1" ;; esac; }
sum() { awk -v a="$1" -v op="$2" -v b="$3" 'BEGIN { printf "%.3f", op == "+" ? a + b : op == "-" ? a - b : a * b }'; }
is() { awk -v a="$1" -v op="$2" -v b="$3" 'BEGIN { exit !(op == ">" ? a > b : a < b) }'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --offset) [ $# -gt 1 ] || stop "--offset needs a number of seconds."; offset="$2"; shift 2 ;;
    --camera) [ $# -gt 1 ] || stop "--camera needs a video file."; camera="$(full "$2")"; shift 2 ;;
    --captions) captions=yes; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) stop "I do not know the option $1." ;;
    *) [ -z "$voice" ] || stop "Give one voice file only."; voice="$(full "$1")"; shift ;;
  esac
done

command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null || stop "Install ffmpeg first: https://ffmpeg.org/download.html"
[ -n "$voice" ] || voice="$camera"
[ -n "$voice" ] || { usage; exit 1; }
[ -f "$voice" ] || stop "There is no file $voice"
[ -z "$camera" ] || [ -f "$camera" ] || stop "There is no file $camera"
if [ -n "$captions" ]; then
  case "$(ffmpeg -hide_banner -filters 2>/dev/null)" in
    *" subtitles "*) ;;
    *) stop "This ffmpeg cannot draw captions. Leave out --captions, and upload captions.srt to YouTube with the video." ;;
  esac
fi
[ -f "$footage" ] || stop "footage.mp4 is missing. Make it with: node submission/video-kit/record.mjs"
echo "$offset" | grep -Eq '^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' || stop "--offset needs a number, such as 0.5 or -0.5."
offset="${offset#+}"

work="$(mktemp -d "${TMPDIR:-/tmp}/one-oven-voice.XXXXXX")"
trap 'rm -rf "$work"' EXIT

length() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1" | tr -d '\r'; }

# 1. The voice as plain sound. This reads any format ffmpeg knows, and gives a true length.
ffmpeg -hide_banner -loglevel error -nostdin -y -i "$voice" -map 0:a:0 -vn -ac 1 -ar 48000 "$work/raw.wav" \
  || stop "I found no sound in $voice"

if is "$offset" "<" 0; then cut="${offset#-}"; delay=0; else cut=0; delay="$offset"; fi
if is "$(length "$work/raw.wav")" "<" "$cut"; then stop "The offset cuts off the whole recording."; fi

# 2. Clean it a little: take out rumble under 80 Hz, then bring it to -16 LUFS in two passes.
clean="highpass=f=80"
loud="loudnorm=I=-16:TP=-1.5:LRA=11"
found="$(ffmpeg -hide_banner -nostats -nostdin -ss "$cut" -i "$work/raw.wav" -af "$clean,$loud:print_format=json" -f null - 2>&1 | tr -d '\r')"
value() { echo "$found" | sed -n "s/.*\"$1\" : \"\\([^\"]*\\)\".*/\\1/p" | tail -n 1; }
level="$(value input_i)"
case "$level" in ""|*inf*) stop "The recording is silent. Check the microphone." ;; esac
echo "Your voice: $(length "$work/raw.wav") s, $level LUFS. Setting it to -16 LUFS."
if is "$level" "<" -40; then echo "WARNING: the recording is very quiet, so noise will be louder too. Try again with the phone closer."; fi
ffmpeg -hide_banner -loglevel error -nostdin -y -ss "$cut" -i "$work/raw.wav" \
  -af "$clean,$loud:measured_I=$level:measured_TP=$(value input_tp):measured_LRA=$(value input_lra):measured_thresh=$(value input_thresh):offset=$(value target_offset):linear=true,aresample=48000,adelay=$(sum "$delay" '*' 1000 | cut -d. -f1):all=1" \
  -c:a pcm_s16le "$work/voice.wav"

# 3. Work out the length, and hold the last picture if the voice needs it.
picture="$(length "$footage")"
sound="$(length "$work/voice.wav")"
hold=0
total="$picture"
if is "$sound" ">" "$picture"; then
  over="$(sum "$sound" - "$picture")"
  hold="$over"
  if is "$over" ">" "$MOST_HOLD"; then
    hold="$MOST_HOLD"
    echo "WARNING: the voice runs $over s past the footage. The picture can wait $MOST_HOLD s, so the last $(sum "$over" - "$MOST_HOLD") s of your voice are cut off. See 'If your take runs long' in SCRIPT.md."
  else
    echo "WARNING: the voice runs $over s past the footage. The last picture stays until you finish."
  fi
  total="$(sum "$picture" + "$hold")"
fi
if is "$total" ">" "$MOST_SECONDS"; then stop "The video would be $total s long. It has to stay under 120 s. Read a little faster, or leave out a sentence."; fi

# 4. Join them. Without captions, a camera or a hold, the picture is copied as it is.
sound_out=(-c:a aac -b:a 128k -ac 1 -ar 48000)
cd "$work"   # so the captions need no path: ffmpeg filters read ":" and "\" in paths as commands
inputs=(-i "$footage" -i voice.wav)
if [ -z "$camera$captions" ] && ! is "$hold" ">" 0; then
  ffmpeg -hide_banner -loglevel error -nostdin -y "${inputs[@]}" -map 0:v:0 -map 1:a:0 -af apad -t "$total" -c:v copy "${sound_out[@]}" -movflags +faststart made.mp4
else
  graph="[0:v]tpad=stop_mode=clone:stop_duration=$hold[base]"
  last=base
  if [ -n "$camera" ]; then
    # A small 16:9 frame with round corners, at the bottom right, where it hides the least.
    round="if(lte(hypot(max(max(24-X,X-W+25),0),max(max(24-Y,Y-H+25),0)),24),255,0)"
    ffmpeg -hide_banner -loglevel error -nostdin -y -f lavfi -i color=c=black:s=320x180 -vf "format=gray,geq=lum='$round'" -frames:v 1 mask.png
    # The camera moves with the voice only when it is the voice.
    if [ "$camera" = "$voice" ]; then inputs+=(-ss "$cut" -i "$camera"); wait_for="$delay"; else inputs+=(-i "$camera"); wait_for=0; fi
    inputs+=(-loop 1 -framerate 30 -t "$(length "$camera")" -i mask.png)
    graph="$graph;[2:v]fps=30,scale=320:180:force_original_aspect_ratio=increase,crop=320:180,setsar=1[flat];[3:v]format=gray[mask]"
    graph="$graph;[flat][mask]alphamerge,setpts=PTS-STARTPTS+$wait_for/TB[face];[$last][face]overlay=W-w-36:H-h-24:eof_action=pass[withface]"
    last=withface
  fi
  if [ -n "$captions" ]; then
    [ -f "$here/captions.srt" ] || stop "captions.srt is missing. Make it with: node submission/video-kit/words.mjs"
    cp "$here/captions.srt" captions.srt
    # Sizes here are for a picture 288 lines high, which is how ffmpeg counts for .srt files.
    graph="$graph;[$last]subtitles=captions.srt:force_style='FontName=Arial,FontSize=13,PrimaryColour=&H00FFFFFF,OutlineColour=&H00101810,BorderStyle=3,Outline=3,Shadow=0,MarginV=11'[withwords]"
    last=withwords
  fi
  # Two passes, so the file comes out just under the size limit.
  rate="$(awk -v most="$MOST_BYTES" -v s="$total" 'BEGIN { r = int((most * 0.965 * 8 / s - 130000) / 1000); print (r > 2500 ? 2500 : r) }')k"
  echo "Drawing the picture again. This takes a few minutes."
  for pass in 1 2; do
    if [ "$pass" = 1 ]; then result=(-an -f null -); else result=(-map 1:a:0 -af apad "${sound_out[@]}" -movflags +faststart made.mp4); fi
    ffmpeg -hide_banner -loglevel error -nostdin -y "${inputs[@]}" -filter_complex "$graph;[$last]format=yuv420p[picture]" -map "[picture]" -t "$total" \
      -c:v libx264 -preset medium -tune animation -b:v "$rate" -pass "$pass" -passlogfile passes -colorspace bt709 -color_primaries bt709 -color_trc bt709 "${result[@]}"
  done
fi

# 5. Check the result before it replaces anything.
size="$(wc -c < made.mp4 | tr -d ' ')"
[ "$size" -le "$MOST_BYTES" ] || stop "The video is $size bytes. The limit is $MOST_BYTES."
made="$(length made.mp4)"
is "$made" "<" 120 || stop "The video is $made s long. It has to stay under 120 s."
mv -f made.mp4 "$out"
echo "Done: submission/video.mp4, $made s, $(sum "$size" '*' 0.000001) MB."
echo "Watch it once from start to end before you upload it."
