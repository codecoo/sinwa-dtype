# Release verification

## Speaker diarization

`sinwa.diarization_benchmark` scores an annotated recording against pyannote Community‑1. It reports missed speech, false alarms, speaker confusion, speaker count, and processing time for both overlap-aware turns and the exclusive turns used to label the transcript. The threshold sweep reuses segmentation and speaker embeddings after the first pass. The reported DER includes overlapping speech and uses a zero-second tolerance around annotation boundaries.

```sh
python -m sinwa.diarization_benchmark ES2004a.Mix-Headset.wav ES2004a.rttm \
  --start 30 --duration 60 --threshold 0.55 --threshold 0.60 --threshold 0.65 \
  --output speaker-results.json
```

Measure a known speaker count with `--expected-speakers N` as a separate run. For a Windows installation, use the installed Python runtime from the app directory. Keep audio and RTTM files on the test machine.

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

## Windows distribution evidence

The Windows workflow publishes a separate `SinwaDtype-windows-build-evidence` artifact. It contains the installer SHA‑256, the audited wheel pins, the package and native file inventories, the FFmpeg source notice, and the Qt LGPL/GPL texts. CI compares the native inventory with files from a clean installation before uploading the installer. The reviewed evidence inventories 10 FFmpeg, 424 PySide6, and 12 Shiboken native binaries. [Windows Actions](https://github.com/codecoo/sinwa-dtype/actions/runs/49476107360)

| Item | Evidence and remaining review |
| --- | --- |
| FFmpeg | The pinned archive identifies revision `b017be31ff`. The inventory records FFmpeg's actual build configuration. Match enabled native libraries, patches, and build material against the sources for the exact distribution. [Pinned build recipes](https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/451e14d68f79cb7aa7916ff7f50961fc306ffb1f) |
| Qt and Shiboken | All four Windows wheels are SHA‑256 pinned. The inspected `.dist-info/licenses` directories carried the Qt Commercial text. Sinwa preserves those files and includes the LGPLv3 and referenced GPLv3 texts published with PySide 6.12.1. Confirm license and source coverage for each included Qt module and native dependency. [PySide source at 6.12.1](https://code.qt.io/cgit/pyside/pyside-setup.git/tree/?h=v6.12.1) · [Qt Base source at 6.12.1](https://code.qt.io/cgit/qt/qtbase.git/tree/?id=5af1a37e31a869cd6eb8a73d82e2c71a450e6634) |
| Qt WebEngine and Chromium | The wheel's native library contains `Chrome/140.0.7339.264`. The Qt Chromium `140-based` source commit listed below reports the same version. Confirm the exact revision used in the wheel, its Qt WebEngine integration, complete third-party notices, and corresponding source and build instructions before public distribution. [Qt Chromium version file](https://code.qt.io/cgit/qt/qtwebengine-chromium.git/plain/chromium/chrome/VERSION?id=4ebcc1426f5233836fe46d17944b465c5a140bbd) |

The file evidence identifies the binaries that shipped in the test installer. Public distribution review still needs the complete corresponding materials and applicable LGPL replacement terms for those binaries. [Third-party notices](../THIRD_PARTY_NOTICES.md)
