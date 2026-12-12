# Voice smoke fixture

[Back to index][navigation]

`voice-smoke.ogg` is a synthetic signal generated specifically for this project.
It contains no recordings, music, samples, or audio extracted from an external
service.

| Property                  | Value                                                              |
| ------------------------- | ------------------------------------------------------------------ |
| Signal                    | 440 Hz sine wave                                                   |
| Source duration           | 2 seconds                                                          |
| Channels                  | 2 (stereo)                                                         |
| Sample rate               | 48,000 Hz                                                          |
| Container / codec         | Ogg / Opus                                                         |
| Bit rate / frame duration | 64 kbit/s CBR / 20 ms                                              |
| Level                     | FFmpeg sine default amplitude multiplied by 0.2                    |
| Fade                      | 50 ms at each end                                                  |
| Demuxed packets           | 101, including the final padded frame                              |
| SHA-256                   | `0378311e8cfcc3e4f74dd3c8aa6bcb07b365d7869d17dafcb9166ab27b841bbc` |

## Generation

Generated with FFmpeg 6.1.1, `6.1.1-essentials_build-www.gyan.dev`, using its
`libopus` encoder. The preparation executable came from the `b6.1.1` release of
[ffmpeg-static][doc-1]. The executable is not included in this repository or
installed as a project dependency.

Run from the repository root with an available FFmpeg build:

```powershell
ffmpeg -hide_banner -loglevel error -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" -af "volume=0.2,afade=t=in:st=0:d=0.05,afade=t=out:st=1.95:d=0.05" -ac 2 -c:a libopus -b:a 64k -vbr off -frame_duration 20 -application audio -map_metadata -1 -fflags +bitexact -flags:a +bitexact fixtures/audio/voice-smoke.ogg
```

The command requires the output file to be absent; regeneration is an explicit
maintenance operation. Different FFmpeg or libopus builds may produce different
bytes. Changes require a new hash and resource test verification.

The prepared file was decoded locally with
`ffmpeg -i fixtures/audio/voice-smoke.ogg -f null -`. Automated tests
independently check the Opus header, stereo / sample rate, nonempty packet
count, and the voice SDK's direct Ogg-to-Opus demux path. The test also
initializes the installed native DAVE session without a network connection.
These checks do not establish audibility in Discord.

## Runtime

The application maps only `fixture:voice-smoke` to this file. Run from the full
repository checkout: `dist/` alone does not contain the fixture. Runtime
playback requires neither FFmpeg nor an Opus encoder package. This fixture does
not define the product's future music catalog.

## Synthetic MP3 input for music pipeline tests

`music-pilot.mp3` is derived solely from the project's own `voice-smoke.ogg`
synthetic signal. It contains no Audius music and is used only for offline
FFmpeg integration tests. SHA-256:
`55107e99f9103c44acc0d23d25752c6ce5efb85c583efe94beac17857df4d0b8`.

Generated with the pinned FFmpeg 9.1 build from the repository root:

```powershell
tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe -hide_banner -loglevel error -i fixtures/audio/voice-smoke.ogg -map_metadata -1 -c:a libmp3lame -b:a 64k -fflags +bitexact -flags:a +bitexact fixtures/audio/music-pilot.mp3
```

The file is a two-second 48 kHz stereo MP3 with encoder padding. Tests decode it
with the real pinned executable and read the resulting Opus packets without a
network connection.

[doc-1]: https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1
[navigation]: ../../README.md
