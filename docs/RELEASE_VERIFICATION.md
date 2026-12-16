# Release verification

## 0.1.21 Preview

[Windows x64](https://github.com/codecoo/sinwa-dtype/actions/runs/49812764745) built from `ff63662` passed the Win32 focus and meeting prompt tests, the Qt WebEngine source chooser and cancellation test, the dependency advisory check, and a clean install with native binary verification and offline Thai transcription. [Installer ZIP](https://github.com/codecoo/sinwa-dtype/actions/runs/49812764745/artifacts/17009671118) · [Evidence and SHA-256](https://github.com/codecoo/sinwa-dtype/actions/runs/49812764745/artifacts/17009626252). Sign in to GitHub to download both. The Windows build is for testing while the source and notice requirements below are outstanding.

The macOS Intel job passed. The Apple Silicon job was cancelled. [macOS results](https://github.com/codecoo/sinwa-dtype/actions/runs/49812764954) · [Ollama text workflow](https://github.com/codecoo/sinwa-dtype/actions/runs/49812764869)

The Linux test run covered 83 Python tests and 30 browser scenarios. The Qt test clicked recording sources and labels, waited for desktop state updates and cancelled the picker. A separate isolated display supplied a video track. The browser test covers missing shared audio, failed note recovery, retry, edits and reopening from the import queue. A 5.2-second synthetic Thai recording passed through Paxa int8 and pyannote offline. The single speaker label matched the sample, but the product name was mistranscribed. Actual two-party Teams and Meet calls, microphone and loopback on physical Windows hardware, macOS privacy prompts and overlapping speech still need device testing.

[Thai video and English subtitles](https://codecoo.github.io/sinwa-dtype/#video) · 56 seconds, 1080 × 1920, 30 fps, H.264 and AAC. The instrumental track matches the previous music-only edit. The site checks covered Thai and English at 320, 390, 768 and 1280 pixels, playback, seeking, subtitle cues and the downloaded MP4.

## 0.1.20 Preview

The Windows x64 test installer built from `7dca6d5` passed clean installation, application startup, UTF-8 transcription, and SHA-256 comparison for all 446 inventoried FFmpeg and Qt binaries. The build ran 82 unit tests and 29 Chromium scenarios, including the welcome screen, recording modes, and the word count. The macOS source installer passed launch, offline Paxa transcription, and Keychain tests on Intel and Apple Silicon.

The Preview is a GitHub release draft. Public Windows redistribution still needs complete corresponding source and third-party notices for the bundled FFmpeg and Qt/Chromium builds. [Windows CI](https://github.com/codecoo/sinwa-dtype/actions/runs/49698715748) · [macOS CI](https://github.com/codecoo/sinwa-dtype/actions/runs/49698715763) · [Draft assembly and checksum verification](https://github.com/codecoo/sinwa-dtype/actions/runs/49700924073)

## 0.1.19 Preview review

The review follows the Windows and macOS startup paths, the loopback request boundary, file decoding and cancellation, cache lifetime, text-provider consent, and installers. The Windows Preview uses the signed-in GitHub Actions download. Public distribution remains subject to the outstanding source and license evidence below.

| Check | Evidence or outstanding requirement |
| --- | --- |
| Source review and regressions | 81 Python tests and 28 Chromium E2E scenarios. Pyflakes reported no findings. Bandit reported zero medium- or high-severity findings after manual review of five calls that use fixed HTTPS paths or local model files. |
| Upload and processing lifecycle | Tested partial-upload cancellation for audio and text, clearing the job slot, suppressing late text results, and retaining the audio or transcript after cancellation. The progress panel reports received bytes during upload and elapsed time and stage during processing. |
| Media input and cache | FFmpeg accepts local file inputs from the supported container list. The decoder rejects output at the 256 MiB limit before ASR. Cache clearing invalidates in-flight cache writes and reports the remaining entry count and bytes. |
| Native credentials and local models | Native key stores, offline Mandarin transcription with two speaker labels, and actual Ollama polish, translation, notes, and actions-only output are verified with test fixtures. |
| Windows dependency staging | Pillow 13.0.0, pip 26.3, and setuptools 84.1.0 replace affected versions found in the previous installer. The new audit also detected that an older `filelock` was retained from the PyTorch package index, so the final Windows build explicitly installs `filelock` 4.3.3. Staging uses one virtual environment's packages and records the advisory check for each distribution. |
| Windows installer integrity | CI checks the installed native files against the staged hashes. The publishing workflow verifies the release version, installer hash, and dependency-advisory report against the successful build evidence. |
| Authenticated cloud generation | Requires a valid OpenAI or OpenRouter account key. The earlier HTTP 401 checks covered rejected keys against the real endpoints. |
| Real meeting capture | Requires a Windows meeting session with labeled speakers for Teams or Meet. Confirm the microphone and system output separately, then measure DER on the combined recording. The AMI figures below cover annotated audio rather than the conferencing-device path. |
| Native distribution evidence | Complete corresponding source and notices for the exact FFmpeg and Qt/Chromium dependencies remain open. The artifact inventories binaries and package versions separately. |
| Intel macOS dependency review | The 0.1.19 source install used PyTorch 2.2.2 for x86_64, which has PyPI advisories. The updated Intel installer provisions native PyTorch and LibTorch 2.15.0 through conda-forge. It checks the package hashes and verifies the loaded Python architecture and PyTorch version. The Intel runner passed installation, desktop launch, offline Paxa transcription, and Keychain persistence. [Intel macOS CI](https://github.com/codecoo/sinwa-dtype/actions/runs/49596711613/job/152728598416) · [Conda-forge PyTorch builds](https://anaconda.org/conda-forge/pytorch/files) |

[Windows CI](https://github.com/codecoo/sinwa-dtype/actions/runs/49527252738) · [macOS CI](https://github.com/codecoo/sinwa-dtype/actions/runs/49527252783) · [Ollama CI](https://github.com/codecoo/sinwa-dtype/actions/runs/49525766557)

The 0.1.19 Windows x64 installer built from `5da9e0b` passed clean installation and runtime verification. PyPI returned advisory data for all 121 staged Python distributions and listed no active advisories for those versions. Verification matched all 446 inventoried FFmpeg and Qt native binaries after installation. The Python advisory check does not cover the native binaries. [Installer ZIP](https://github.com/codecoo/sinwa-dtype/actions/runs/49527252738/artifacts/16874070216) · [Build evidence and installer SHA‑256](https://github.com/codecoo/sinwa-dtype/actions/runs/49527252738/artifacts/16873306411)

## Speaker diarization

`sinwa.diarization_benchmark` scores an annotated recording against pyannote Community‑1. It reports missed speech, false alarms, speaker confusion, speaker count, and processing time for both overlap-aware turns and the exclusive turns used to label the transcript. The threshold sweep reuses segmentation and speaker embeddings after the first pass. The reported DER includes overlapping speech and uses a zero-second tolerance around annotation boundaries.

```sh
python -m sinwa.diarization_benchmark ES2004a.Mix-Headset.wav ES2004a.rttm \
  --start 30 --duration 60 --threshold 0.55 --threshold 0.60 --threshold 0.65 \
  --output speaker-results.json
```

Measure a known speaker count with `--expected-speakers N` as a separate run. For a Windows installation, use the installed Python runtime from the app directory. Keep audio and RTTM files on the test machine.

For a Teams or Google Meet validation on Windows, select **Include Windows output audio from all apps**. Record a local speaker, a remote speaker, both at once, and a quiet interval. After Sinwa combines the tracks, export **Save recording**, **Save an individual track → Microphone**, and **Save Windows audio track**. Play the individual tracks to check where each voice is present. If Sinwa reports silent Windows output, confirm the app is playing through the default Windows output device and repeat the capture. Keep the RTTM timestamps relative to the start of the combined audio. If the combined audio is WebM, decode it first with `ffmpeg -i meeting.webm -ac 1 -ar 16000 meeting.wav`.

The sample uses seconds 30–90 from two meetings in the AMI test split. `ES2004a` uses the pinned RTTM and `EN2002b` uses the audio and annotations from row 0 of the first SDM test shard. A speaker-second counts each simultaneous speaker separately. [AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/) · [Pinned RTTM](https://github.com/pyannote/AMI-diarization-setup/blob/67c2d539286e89f68952d5dcf83912bd9f01dfae/only_words/rttms/test/ES2004a.rttm) · [Pinned SDM test shard](https://huggingface.co/datasets/diarizers-community/ami/blob/8cdaae2eaf968f3b000b6eb1204ab9b8db006ed0/sdm/test-00000-of-00003.parquet)

| AMI audio source | Reference speakers | Overlap-aware DER | Exclusive DER | Exclusive missed / false alarm / confusion |
| --- | ---: | ---: | ---: | --- |
| ES2004a mixed headset mics | 3 | 49.01% | 50.84% | 10.793 / 0.020 / 0.987 speaker-seconds |
| ES2004a single room mic | 3 | 114.09% | 111.04% | 14.040 / 9.291 / 2.441 speaker-seconds |
| EN2002b single room mic | 4 | 61.83% | 63.56% | 12.801 / 1.864 / 6.551 speaker-seconds |

All three thresholds produced the same score within each test case. Community‑1 keeps its default threshold of `0.60`. DER can exceed 100% when the error time exceeds the reference speech time. Missed speech was the largest error in all three cases. The ES2004a room mic also had substantially more false alarms than the headset mix. Validate labeled Thai and mixed-language meetings, including Teams or Meet calls with overlap and room noise, before using these results to estimate accuracy on user recordings.

## Provider and key checks

Windows and macOS CI exercise the native credential backend with a uniquely named synthetic key. The check saves it through the installed app, starts a fresh process to read and use it against a fixture, clears it, and starts another fresh process to check removal. macOS uses a temporary Keychain on the CI runner. The browser regression covers a temporary Keychain or Credential Manager read failure without prompting for an already saved key when the store recovers.

Ollama 0.40.22 with `qwen3:4b-instruct-2507-q4_K_M` passed model discovery, polish, English translation, general meeting notes, and the actions-only template using synthetic input on CPU. In a comparison run, `qwen2.5:3b` returned valid source quotes and classified an explicit action as discussion. Run the same test against a user-configured cloud model by setting the appropriate API key in the environment of a trusted machine. The script sends only its built-in sample text. [Ollama CI result](https://github.com/codecoo/sinwa-dtype/actions/runs/49476107247)

```sh
python -m tests.text_model_smoke --provider local --model qwen3:4b-instruct-2507-q4_K_M
python -m tests.text_model_smoke --provider openrouter --model openrouter/free
```

OpenAI uses `OPENAI_API_KEY` and the model selected in that account. OpenRouter uses `OPENROUTER_API_KEY`. Both live endpoints returned HTTP 401 for the intentionally invalid key and Sinwa classified both as `key_rejected`. A valid account is required to check generation and account-specific limits.

After the workflow is on `main`, a repository maintainer can store the selected key in the GitHub Actions environment named `provider-smoke`. From **Actions → Text model workflow**, manually select the provider and enter its model ID. Only the selected secret is exposed to the test step. This check runs with synthetic text on explicit dispatch from `main`.

## Windows distribution evidence

The Windows workflow publishes a separate `SinwaDtype-windows-build-evidence` artifact. It contains the installer SHA‑256, the audited wheel pins, the package and native file inventories, the FFmpeg source notice, and the Qt LGPL/GPL texts. CI compares the native inventory with files from a clean installation before uploading the installer. The reviewed evidence inventories 10 FFmpeg, 424 PySide6, and 12 Shiboken native binaries. [Windows Actions](https://github.com/codecoo/sinwa-dtype/actions/runs/49476107360)

| Item | Evidence and remaining review |
| --- | --- |
| FFmpeg | The pinned archive identifies revision `b017be31ff`. The inventory records FFmpeg's actual build configuration. Match enabled native libraries, patches, and build material against the sources for the exact distribution. [Pinned build recipes](https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/451e14d68f79cb7aa7916ff7f50961fc306ffb1f) |
| Qt and Shiboken | All four Windows wheels are SHA‑256 pinned. The inspected `.dist-info/licenses` directories carried the Qt Commercial text. Sinwa preserves those files and includes the LGPLv3 and referenced GPLv3 texts published with PySide 6.12.1. Confirm license and source coverage for each included Qt module and native dependency. [PySide source at 6.12.1](https://code.qt.io/cgit/pyside/pyside-setup.git/tree/?h=v6.12.1) · [Qt Base source at 6.12.1](https://code.qt.io/cgit/qt/qtbase.git/tree/?id=5af1a37e31a869cd6eb8a73d82e2c71a450e6634) |
| Qt WebEngine and Chromium | The SHA-256-verified WebEngine wheel's DLL contains WebEngine `6.140.0`, Chromium `140.0.7339.264`, and security patch level `157.0.8103.50`. All three match the upstream Qt WebEngine `v6.140.0` source and its Chromium submodule. Obtain confirmation of the wheel's build inputs and flags and the complete corresponding source and third-party notices before public redistribution. [Qt WebEngine source](https://github.com/qt/qtwebengine/tree/e081473af432e2b09d17caa3ca3bffd45992a0bd) · [Version and patch level](https://github.com/qt/qtwebengine/blob/e081473af432e2b09d17caa3ca3bffd45992a0bd/CHROMIUM_VERSION) · [Pinned Chromium submodule](https://github.com/qt/qtwebengine-chromium/tree/e2b413ea3e2dc3c533335e12297abfda95b26cfa) |

The file evidence identifies the binaries that shipped in the test installer. Public distribution review still needs the complete corresponding materials and applicable LGPL replacement terms for those binaries. [Third-party notices](../THIRD_PARTY_NOTICES.md)
