@echo off
rem Lays your recorded voice over the silent footage and writes submission\video.mp4.
rem
rem   add-voice.bat my-voice.m4a
rem
rem This does the basic case only. For --offset, --camera or --captions, run
rem ./add-voice.sh in Git Bash.
setlocal EnableExtensions DisableDelayedExpansion

if "%~1"=="" (
  echo Give your recording: add-voice.bat my-voice.m4a
  exit /b 1
)
if not exist "%~1" (
  echo STOPPED: there is no file "%~1"
  exit /b 1
)
where ffmpeg >nul 2>nul && where ffprobe >nul 2>nul
if errorlevel 1 (
  echo STOPPED: install ffmpeg first. In a new window, run: winget install Gyan.FFmpeg
  exit /b 1
)
set "footage=%~dp0footage.mp4"
set "made=%~dp0..\video.new.mp4"
set "out=%~dp0..\video.mp4"
if not exist "%footage%" (
  echo STOPPED: footage.mp4 is missing. Make it with: node submission/video-kit/record.mjs
  exit /b 1
)

set "picture="
set "sound="
for /f "delims=" %%s in ('ffprobe -v error -show_entries format^=duration -of csv^=p^=0 "%footage%"') do set "picture=%%s"
for /f "delims=" %%s in ('ffprobe -v error -show_entries format^=duration -of csv^=p^=0 "%~1"') do set "sound=%%s"
for /f "delims=." %%s in ("%picture%") do set "picturesec=%%s"
for /f "delims=." %%s in ("%sound%") do set "soundsec=%%s"
if not defined picturesec (
  echo STOPPED: footage.mp4 cannot be read. Make it again with: node submission/video-kit/record.mjs
  exit /b 1
)
if %picturesec% GEQ 120 (
  echo STOPPED: the footage is %picture% s long. The video has to stay under 120 s.
  exit /b 1
)
if not defined soundsec set "soundsec=0"
if "%soundsec%"=="N/A" set "soundsec=0"
if %soundsec% GEQ %picturesec% (
  echo WARNING: your voice is %sound% s and the footage is %picture% s, so the end of your voice is cut off.
  echo Run ./add-voice.sh in Git Bash: it holds the last picture for up to 4 seconds.
)

ffmpeg -hide_banner -loglevel error -nostdin -y -i "%footage%" -i "%~1" -filter_complex "[1:a:0]highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,apad[voice]" -map 0:v:0 -map "[voice]" -t %picture% -c:v copy -c:a aac -b:a 128k -ac 1 -ar 48000 -movflags +faststart "%made%"
if errorlevel 1 (
  if exist "%made%" del "%made%"
  echo STOPPED: ffmpeg could not join your voice and the footage. Does the file have sound in it?
  exit /b 1
)
move /y "%made%" "%out%" >nul
echo Done: submission\video.mp4
echo Watch it once from start to end before you upload it.
