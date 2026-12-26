<p align="center"><img src="site/assets/logo.png" alt="" width="96"></p>

# Sinwa Dtype

**Free, open-source Thai and English dictation and meeting transcription for Windows and Mac.** Record your thoughts, edit the transcript, and copy the result into your work. Keep meeting audio with timestamps and check source quotes before sharing a summary.

[Product website](https://codecoo.github.io/sinwa-dtype/) · [Windows downloads](https://github.com/codecoo/sinwa-dtype/releases) · [macOS install](macos/README.md) · [English and Thai guide](https://codecoo.github.io/sinwa-dtype/guide.html) · [Report an issue](https://github.com/codecoo/sinwa-dtype/issues)

![Sinwa Dtype Dictation welcome screen showing the shortcut and word count](site/assets/app-welcome.webp)

## 0.1.24 Preview

The app can stop recording when the tracked call is confirmed to have ended. Meeting history clears the New badge when a note is opened or marked read. Cancelling a transcription keeps the recorded audio available for retry.

**A smaller Thai speech model for local transcription.** [Lomasub-open Q4](docs/LOMASUB.md) runs on CPU for files and meetings. Download its 103 MB weights separately on Windows x64 or Apple Silicon. Paxa remains the bundled default.

**ถอดเสียงไทยบนเครื่องด้วย Lomasub-open Q4** เปิดตั้งค่า → การถอดเสียง ติดตั้งส่วนเสริม ทดสอบคลิปสั้น แล้วเลือกใช้กับไฟล์และการประชุม [คู่มือภาษาไทย](docs/LOMASUB.md#thai)

![Lomasub-open selected in the app](site/assets/lomasub-en.webp)

**From meeting to searchable notes.** Start from a Teams or Google Meet prompt, record a new note, or import audio and video. Choose a recording source, check who said what, and edit a summary alongside your own notes. With automatic history on, a note appears when recording stops, even if transcription later needs a retry.

[Watch the 56-second Thai demo](https://codecoo.github.io/sinwa-dtype/#video) · [Meeting guide](https://codecoo.github.io/sinwa-dtype/guide.html#meetings) · [Download the Reel](https://codecoo.github.io/sinwa-dtype/assets/sinwa-demo-th.mp4)

![Sinwa meeting library with New note, Import file and searchable history](site/assets/app-meetings.webp)

**Don’t Type. Just speak.** The name **DType** comes from “Don’t Type”. Sinwa opens to Dictation with your configured shortcut, instructions for the selected recording mode, and a word count for the current transcript. The welcome screen is available in English, Thai, and Simplified Chinese.

On Windows, Meetings warns when the system track is silent and lets you save the microphone and system tracks separately after a successful mix. The Intel Mac source installer provisions Python 3.12 and PyTorch 2.15.0. [English and Thai guide](https://codecoo.github.io/sinwa-dtype/guide.html) · [Preview test results](docs/RELEASE_VERIFICATION.md)

**Downloads.** [Windows x64 installer ZIP](https://github.com/codecoo/sinwa-dtype/releases/download/v0.1.24-preview.1/SinwaDtype-0.1.24-Windows-x64-online.zip) · [Mac installer ZIP](https://github.com/codecoo/sinwa-dtype/releases/download/v0.1.24-preview.1/SinwaDtype-0.1.24-macOS.zip) · [Release notes and checksums](https://github.com/codecoo/sinwa-dtype/releases/tag/v0.1.24-preview.1).

Maintainers publish both platforms through the [desktop preview workflow](docs/DESKTOP_RELEASE.md). It verifies release notes, README links and website links before packaging and publishes the matching website after native checks.

## Get started

| Platform | Installation | What to expect |
|---|---|---|
| Windows x64 | [Windows guide](windows/README.md) | Windows 10 1809 or later, or Windows 11. The online ZIP uses installed Python 3.12 x64 and FFmpeg, then downloads Paxa int8 and pyannote. |
| Mac | [macOS guide](macos/README.md) | macOS 14 or later. Install Python 3.12 first on Apple Silicon. The Intel source installer provisions its own Python. Automatic speaker identification is available on Apple Silicon. |

## Everyday workflows

- **Dictate.** Hold the mic button to talk, then release it to finish. Select **Start / Stop** if you prefer a toggle. The current Windows source also supports **Ctrl+Alt+D** across apps and **Ctrl+Alt+Esc** to cancel.
- **Record a meeting.** Capture the microphone and Windows output or shared-tab audio, or import a file. After stopping, review the timestamped transcript and speaker labels, generate notes with source quotes, and find the meeting in local history. Live captions are off by default and available in Settings.
- **Polish, translate, and summarize.** Pick Ollama or connect OpenAI or OpenRouter under **Settings → Text models**. **Test translation** checks sample output before you use your own text.
- **Tune recognition.** Start with Paxa int8. Windows Dictation can trim non-speech at the edges and reduce background audio during long pauses while preserving the timing. For file transcription, test installed alternatives in **Settings → Speech recognition**.

### Mandarin transcription

Install **Whisper Small** under **Settings → Speech recognition**. In **Meetings**, choose **Mandarin (Whisper Small)** or **Detect automatically (Whisper Small)**. In **Dictation**, choose **Mandarin (Whisper Small)** in the in-app speech selector and use the mic button. The transcript appears after recording stops. For other imported audio, select Whisper Small and Chinese under **Settings → Speech recognition**.

Meeting translation and summaries support **简体中文 (Simplified)** and **繁體中文 (Traditional)**, as well as Thai and English. The original transcript, timestamps, and speaker labels stay available for review. The app interface also offers **简体中文**. [Mandarin setup and validation](docs/CHINESE_SUPPORT.md)

## Meeting notes

Open **Meetings → New note** to record and write, or **Import file** to transcribe audio or video. With automatic history enabled, stopping a recording creates its note before transcription starts. A failed recording job can be retried from history when its recovery audio is available. Open a note to edit the transcript, rename speakers or revise the summary. Search and flag notes from the library.

**Stop recording when the meeting ends** is on by default under **Settings → Meeting recording** and works independently of automatic start. It follows the call associated with the recording. Windows can confirm an end when the call returns to a lobby or its window closes. The paired Google Meet extension confirms a return to the lobby or a closed tab. A missing signal, an ambiguous call, or a macOS window title alone leaves the recording running. The recording limit and manual stop still apply.

In **New note → Recording sources**, select one additional audio source at a time. Shared audio captures the chosen tab or screen when the picker supplies audio. Windows output captures **all apps** on the default output device. Screen video is independent. If the picker has no audio, choose Windows output explicitly or clear shared audio to use just the microphone. Screen sharing requires a manual start and a selection in the app window.

**Other changes in 0.1.24 Preview**

- Windows staging omits the CPython installer, debug copies of Qt WebEngine resources and selected upstream test scripts. Offline Paxa, speaker identification, WebView2 and the Qt fallback remain bundled or available as before. [Windows storage and uninstall guide](windows/README.md) · [Read-only storage report](windows/Measure-Storage.ps1)
- The home screen defers meeting history until Meetings opens. A second Windows launch checks for a running app before initializing audio. macOS keeps deep native import checks in the installer and the `--check` command.

- On Windows, a Teams or Meet title identifies a candidate window. The prompt requires a visible leave-call control. For background Meet tabs, pair the browser companion. Returning to the lobby or leaving through the paired tab resets the prompt for the next call, even if you dismissed the previous one. On macOS, title-only hints for these apps require explicit opt-in. Live captions and unattended recording remain separate settings.
- For a solo recording, choose **Speaker options → 1 speaker** to skip speaker inference. Automatic mode keeps timestamps and fills brief unmatched fragments only when the detected voice covers most of the transcript. When background noise reduces the difference between quiet and loud passages, CPU processing uses more overlapping windows. This takes extra time to help distinguish voices. Review labels before sharing.
- **Settings → About** shows the runtime, speech engine, text model and most recent worker time. This time excludes upload, audio conversion and online summarization. Long OpenRouter summaries keep the selected model and credential across batches. Automatic summaries remain local.

## Supported models

Sinwa uses separate models for speech recognition, speaker identification, and text tasks. The bundled speech models run on your device after installation. Each downloadable model has its own terms. [Third-party notices](THIRD_PARTY_NOTICES.md) · [About and licenses](https://codecoo.github.io/sinwa-dtype/about.html#licenses)

### On-device speech and speaker models

| Model | Availability and use | Weights and terms |
|---|---|---|
| **Paxa PoopeyASR 50M int8** | **Bundled default for Thai and English speech recognition.** Used by Dictation, live captions when enabled, and file and meeting transcription until you select an add-on. | CC BY-SA 4.0. [Model card](https://huggingface.co/paxalabs/paxa-poopeyasr-50m) |
| **pyannote Community-1** | **Bundled speaker identification** for meetings on Windows x64 and Apple Silicon. It assigns speaker labels. Intel Macs support editing speaker labels manually. | CC BY 4.0. [Model card](https://huggingface.co/pyannote/speaker-diarization-community-1) |
| **Whisper Small** | Optional multilingual file and meeting transcription through Faster-Whisper/CTranslate2. Detect the language automatically or select Thai, English, or another supported input language. | MIT for the converted checkpoint. [Model card](https://huggingface.co/Systran/faster-whisper-small) |
| **[Lomasub-open Q4](https://lomasub.ai/open)** | Optional CPU transcription for Thai files and meetings with segment times. [Setup and checksum](docs/LOMASUB.md) | [Apache-2.0 weights](https://huggingface.co/lomasub/lomasub-open), 103 MB plus runtime. |
| **OpenThai 2.0 ASR Streaming ONNX int8** | Optional on-device Thai and mixed Thai–English file and meeting transcription. Requires the expected ONNX assets and a compatible `engine.py` runner that you have permission to use. | OpenMDW 1.1 for the weights. The runner has separate terms. [Model card](https://huggingface.co/iapp/OpenThai2.0-ASR-Streaming-ONNX) |
| **OpenThai 2.1 ASR Offline** | Optional on-device file and meeting transcription from 0.1.17 Preview. Thai is the default input language. You can select English in Settings. Downloads about 3.24 GB of weights and runs through Transformers on CPU. | OpenThai Community License 1.1. The weights are installed separately. [Setup guide](docs/OPENTHAI_21.md) · [Model card](https://huggingface.co/iapp/OpenThai2.1-ASR-Offline-20261212) |
| **Gemma 4 E2B LiteRT** | Optional file and meeting transcription through LiteRT-LM. Available on Windows x64 and Apple Silicon. | Apache-2.0 for this LiteRT artifact. [Model card](https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm) |

To install an add-on, open **Settings → Speech recognition**, follow the instructions for your platform, and select **Test transcription** with a short clip. Choose **Use for file transcription** to apply it to imported files and recorded meetings.

### Local and online text models

Use **Settings → Text models** to choose a model for polishing, translation, or meeting summaries. Automatic meeting summaries and optional live translation use a configured **local Ollama** model.

| Provider | Default and compatible models |
|---|---|
| **Local Ollama** | No model is bundled or preselected. Select an installed text-generation model, then use **Test translation**. Open-weight examples include Qwen3 4B and the Thai-capable Typhoon 2.1 Gemma 3 4B. [Qwen3 on Ollama](https://ollama.com/library/qwen3:4b) · [Typhoon on Ollama](https://ollama.com/scb10x/typhoon2.1-gemma3-4b) |
| **OpenRouter** | The default provider shown in Settings, with **`openrouter/free`** prefilled. Enter an API key and confirm the request before sending text. The router selects from available free models. Availability and limits can vary by request and account. You can also choose a specific compatible text model. [Free Models Router](https://openrouter.ai/openrouter/free) |
| **OpenAI** | Optional online provider for text tasks. Enter an API key and select a chat model available to your account. No model is prefilled. Confirm before sending text. [OpenAI models](https://platform.openai.com/docs/models) |

### Other Thai ASR models

**Genius-Tree Pruksa v3.0** and **VISAI OpenSpeech** are open-weight models to evaluate separately. They require their own adapters. The leaderboard’s **Chinda ASR Pro v2.7**, **MAI-Transcribe-2 and 2.5**, and **Paxa STT lite** are speech APIs without a Sinwa integration. [Thai ASR Leaderboard](https://thai-asr-leaderboard.visai.ai/) · [Pruksa v3.0](https://huggingface.co/geniustree/pruksa) · [VISAI OpenSpeech](https://huggingface.co/VISAI-AI/visai-openspeech-offline-flash-preview)

## Privacy

Speech recognition and speaker identification run locally. Sinwa asks before sending text to an online provider. Meeting history and recording recovery are stored locally in the app profile. See the [Windows guide](windows/README.md) for recording storage, recovery and export.

## Develop from source

**Windows.** Install Python 3.12 x64 and FFmpeg, then run the following from the repository root in PowerShell. When using models outside the offline package, accept the terms for [Paxa](https://huggingface.co/paxalabs/paxa-poopeyasr-50m) and [pyannote Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) in the same Hugging Face account you use during setup.

```powershell
.\windows\Install.ps1 -Meetings
.\windows\Setup-Models.cmd --meetings
.\windows\Start-Sinwa.cmd
```

**macOS desktop preview.** Install Sinwa Dtype.app for macOS 14 or later. Apple Silicon and Intel installation commands, model support and microphone permissions are covered in the [macOS setup guide](macos/README.md).

**Linux development.** Install Python 3.12 and FFmpeg on your PATH. Use a Hugging Face read token with access to the model repositories.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-meetings.txt
.venv/bin/hf auth login
.venv/bin/python -m sinwa.models --meetings
.venv/bin/python -m sinwa.server
```

Open `http://127.0.0.1:8765` for local development. For an offline run, set `HF_HUB_OFFLINE=1` after downloading the weights. See the [Windows troubleshooting guide](windows/README.md) for runtime and model setup.

### Product website

The bilingual product page and user guide are in `site/`. To review the standalone website locally, run `python -m http.server 3000 --bind 127.0.0.1 --directory site` and open `http://127.0.0.1:3000`.

### Tests

```bash
python -m unittest discover -s tests -v
npm install --no-save --no-package-lock playwright
npx playwright install chromium
python tests/smoke.py
```

The browser suite uses real FFmpeg with test speech providers. Set `CHROMIUM_PATH` to reuse a local Chromium installation. See [E2E results](docs/SPEAKLY_E2E_REPORT.md) for real-model checks and remaining Windows checks.

Before building a release, update the versioned guides and release notes and run `python scripts/check_release_docs.py`. [Release checklist](RELEASE_READINESS.md#เอกสารก่อนบิวด์รีลีส)

## License

Sinwa Dtype’s original source code is licensed under the [MIT License](LICENSE). Third-party models, fonts, dependencies and runtime components retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.md) and the [Handy English model review](docs/HANDY_ENGLISH_MODELS.md).
