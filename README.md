<p align="center"><img src="site/assets/logo.png" alt="" width="96"></p>

# Sinwa Dtype

**Local Thai and English dictation and meeting transcription for Windows.**

Use a global shortcut to dictate into the app you’re working in. Record or import a meeting, review who said what, and export the transcript. Speech recognition and speaker identification run on your device.

[Product website](https://sinwa-dtype-product.jokeyalpaca256.chatgpt.site) · [Download Windows Preview](https://github.com/codecoo/sinwa-dtype/releases/tag/v0.1.12-preview.1) · [Windows guide](windows/README.md) · [Roadmap](ROADMAP.md) · [Report an issue](https://github.com/codecoo/sinwa-dtype/issues)

## Quick start

1. On Windows 10 version 1809 or later, or Windows 11 **x64**, download the **offline setup** from the release page. The release also provides a SHA-256 checksum.
2. Launch **Sinwa Dtype Preview** and use **Settings → System check** to check the microphone and local runtime.
3. In a text field, press **Ctrl+Alt+D** to start or stop dictation. Press **Ctrl+Alt+Esc** to cancel. To transcribe a meeting instead, open **Meetings** and record or import audio.

The public installer is **0.1.12 Preview**. The source checkout contains newer workflows. See the [Windows guide](windows/README.md) and [test report](docs/SPEAKLY_E2E_REPORT.md) for source features and Windows verification status.

## Features

| Workflow | What you can do |
|---|---|
| **Dictation** | Dictate Thai and English, add names and vocabulary, and copy the transcript if the target field changes. |
| **Meetings** | Record or import WAV, M4A, or MP4. Review and edit timestamped lines and speaker labels. Export TXT, Markdown, or SRT. |
| **Text models** | Use Ollama for local translation, rewriting and summaries. OpenAI and OpenRouter are optional for manually requested text tasks. |
| **Speech models** | Start with bundled Paxa PoopeyASR int8. Source builds provide setup and testing controls for optional user-installed speech engines. |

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

The bilingual landing page and logo assets are in `site/`. To review the standalone website locally, run `python -m http.server 3000 --bind 127.0.0.1 --directory site` and open `http://127.0.0.1:3000`.

### Tests

```bash
python -m unittest discover -s tests -v
npm install --no-save --no-package-lock playwright
npx playwright install chromium
python tests/smoke.py
```

The browser suite uses real FFmpeg with test speech providers. Set `CHROMIUM_PATH` to reuse a local Chromium installation. See [E2E results](docs/SPEAKLY_E2E_REPORT.md) for real-model checks and remaining Windows checks.

## License

Sinwa Dtype’s original source code is licensed under the [MIT License](LICENSE). Third-party models, fonts, dependencies and runtime components retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.md) and the [Handy English model review](docs/HANDY_ENGLISH_MODELS.md).
