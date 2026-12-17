# Mandarin support

This guide covers the 0.1.22 Preview.

1. Open **Settings → Speech recognition**, select **Whisper Small**, and follow the installation instructions. Check the files and use **Test transcription** on a short Mandarin clip.
2. In **Meetings → New note** or **Meetings → Import file**, choose **Mandarin (Whisper Small)**, then record or import audio. **Detect automatically (Whisper Small)** detects the input language, but mixed-language recordings need careful review. Use **Dictation → In-app speech language** to dictate Mandarin with the mic button and receive text after Stop.
3. Edit the original transcript alongside its translation. Select Simplified Chinese, Traditional Chinese, Thai, or English for translation and summary. Check summary items against their timestamped source quotes before saving to history or exporting.
4. Choose **简体中文** under **Interface language** to use the Simplified Chinese interface. Speech language and output script are independent of this setting.

Paxa int8 remains the bundled default for Thai and English. Mandarin uses an optional local download of about 464 MiB for the Whisper Small model files, plus the runtime dependencies. The global dictation shortcut and live recognition continue to use Paxa. The ASR transcript can contain either Chinese script, and translation into a selected script is a separate text-model task. Cantonese and a Traditional Chinese interface are future work.

## Validation

During the original Mandarin rollout, the Python suite passed 66 tests. The Chromium E2E suite passed 23 scenarios, including missing Whisper guidance, post-stop Mandarin dictation, automatic language selection, translation, summary source links, history reload, and UTF-8 SRT export. Browser model responses are fixtures. The API tests verify text model request and response handling without contacting a live provider.

The local HTTP test used real FFmpeg, Whisper Small int8, and pyannote Community-1. A 12-second WebM (AISHELL-1 test rows 0 and 5000) returned two timestamped speaker labels in 30.83 seconds. A 25-second WebM (rows 0, 3, 5000, and 5001) returned two labels in 55.59 seconds in an isolated retry after the concurrent run hit the test client's 180-second timeout. Identical requests reused the cached transcript with both labels and timestamps. This checks the pipeline with two voices. Accuracy and latency need larger meeting and hardware samples.

### Reproduce the speech benchmark

Use [AISHELL-1](https://openslr.org/33/) Mandarin audio and a hand-checked English reference. The development smoke benchmark used rows 0, 3, 7, 11, 15, 19, 23, 27, 31, 35, 39, and 43 of the [carlot/AIShell test split](https://huggingface.co/datasets/carlot/AIShell/viewer/default/test). Convert each clip to mono 16 kHz PCM WAV. For the noise cases, add seeded white noise at 10 dB SNR to the first six clips. For mixed input, concatenate the first three Mandarin clips individually with the same English clip. These are short speech samples and synthetic stress cases.

Make a JSON array of test cases with `id`, `file`, and `reference`. Use paths relative to the manifest and set `SINWA_ASR_DIR` to the directory containing the installed Whisper add-on:

```bash
python -m sinwa.benchmark clean.json --engine whisper --language zh --output clean-result.json
python -m sinwa.benchmark noise.json --engine whisper --language zh --output noise-result.json
python -m sinwa.benchmark mixed.json --engine whisper --output mixed-result.json
```

Character error rate (CER) excludes punctuation and spacing, and counts differences between Simplified and Traditional characters. RTF divides processing time, including add-on load, by audio duration. A factor of 1.0 takes as long as the recording. Measurements are from a Linux x64 cloud environment with a two-CPU quota. Other validation ran on the same machine, so RTF is indicative.

| Whisper Small int8 input | Clips | Reference characters | CER | RTF |
| --- | ---: | ---: | ---: | ---: |
| Mandarin, forced `zh` | 12 | 175 | 17.7% | 1.78 |
| Mandarin, 10 dB SNR, forced `zh` | 6 | 86 | 12.8% | 1.17 |
| Mandarin then English, auto-detect | 3 | 195 | 54.4% | 1.53 |

On the same six clips before adding noise, CER was 10.5%. Two of the three mixed clips omitted most or all English. Review mixed speech against the source audio, especially names, amounts, and dates. These measurements support an opt-in Mandarin preview for editable transcripts. Live captioning, reliable mixed-language transcription, and automatic insertion need separate validation.

### Qwen3-ASR comparison

[Qwen3-ASR-0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) was run locally on the same clips with BF16 weights and a warm resident model. The 1.88 GB checkpoint was verified against its published SHA-256. The test used `qwen-asr` 0.0.6 and deferred an unused Japanese aligner import for Python 3.12. Word alignment was disabled.

| Input | CER | Warm RTF |
| --- | ---: | ---: |
| Mandarin | 0 of 175 edits | 1.52 |
| Mandarin, 10 dB SNR | 0 of 86 edits | 0.70 |
| Mandarin then English, auto-detect | 30.8% | 0.82 |

Qwen matched the short Mandarin references after punctuation normalization. All three mixed outputs kept the English section, while the Mandarin portions were omitted or translated. The benchmark does not establish production accuracy. Qwen remains a candidate until dependency installation, timing alignment, and meeting performance are validated on Windows and macOS. Its warm timings use a separate harness and should not be compared directly with Whisper's per-job timings.

### Before publishing

- On the packaged Windows x64 app, install Whisper alongside the bundled Paxa and pyannote. Record from the microphone and Windows output in Teams or Meet, verify speaker labels and seeking, then try cancellation and recovery.
- On the macOS desktop app, verify microphone permissions, hold-to-talk, Start / Stop, and reopen saved Chinese meetings. On Intel, check that manual speaker labels remain available.
- Run translation and summary on the actual Ollama model or online provider selected for validation. Compare names, dates, numbers, the chosen script, and source quotes with a human reference.
- Run a longer two-to-four-speaker meeting corpus and compare short recordings and cold-start latency before enabling Mandarin for live captions or the global shortcut.
