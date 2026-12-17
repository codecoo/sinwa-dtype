# Sinwa Dtype 0.1.23 · macOS Preview

[Download the Mac installer ZIP](https://github.com/codecoo/sinwa-dtype/releases/download/v0.1.23-preview.1/SinwaDtype-0.1.23-macOS.zip). Extract it and open `macos/Install Sinwa.command`. Internet access is required during setup.

The desktop preview supports macOS 14 Sonoma or later. Both Apple Silicon and Intel use Paxa PoopeyASR int8 for dictation and file transcription. Apple Silicon also includes pyannote Community-1 for automatic speaker identification.

## Install from source

On Apple Silicon, install native Python 3.12 using the macOS universal2 installer or Homebrew. On Intel, the Sinwa installer downloads a private Python 3.12 environment with PyTorch 2.15.0 from conda-forge. [Python.org installer](https://www.python.org/downloads/release/python-31210/) · [Intel PyTorch packages](https://anaconda.org/conda-forge/pytorch/files)

```bash
bash macos/install.sh
```

Run the installer from the Sinwa Dtype source folder. It installs **Sinwa Dtype.app** in **Home → Applications** for your user account and sets up an isolated Python environment. It uses FFmpeg from your PATH when available and installs a prebuilt FFmpeg through the [imageio-ffmpeg wheel](https://pypi.org/project/imageio-ffmpeg/0.6.0/) otherwise. The first install downloads dependencies and verifies the model files against pinned SHA-256 hashes. Dictation, transcription and supported speaker identification can use the installed models offline. For translation and editing, select Ollama or an online provider in **Settings → Text models**.

For optional file transcription engines, open **Settings → Speech recognition**, choose an engine, and follow the Terminal commands and model download instructions. Test a short clip before selecting **Use for file transcription**. OpenThai 2.1 Offline is available from 0.1.17 Preview. Gemma LiteRT and [Lomasub-open Q4](../docs/LOMASUB.md) require Apple Silicon. Lomasub adds offline Thai file and meeting transcription with a separate 103 MB model. [OpenThai setup](../docs/OPENTHAI_21.md)

## Microphone and meetings

In Meetings, start a new note or import audio or video. Teams and Google Meet window hints can offer a recording prompt. A Teams title alone requires a manual start, even when automatic recording is enabled. If the call title is unavailable or unrecognized, start from Meetings. macOS may require Screen Recording permission to read browser window titles. Ask participants before recording. With automatic history enabled, the note is saved at Stop. Use Notes and Transcript to edit the summary, speaker labels, and transcript. Windows output capture is specific to Windows. [Watch the demo](https://codecoo.github.io/sinwa-dtype/#video) · [Meeting guide](https://codecoo.github.io/sinwa-dtype/guide.html#meetings)

Open **Sinwa Dtype** in Finder and allow microphone access when macOS asks. If access was denied, check **System Settings → Privacy & Security → Microphone** and reopen the app. Dictation and meetings can record from the selected microphone. The welcome screen in **Dictation** shows **Option + Shift + D**, instructions for **Hold to talk** or **Start / Stop**, and the word count for the current transcript. The shortcut works while Sinwa is focused.

On Intel, meeting transcription, manual speaker labels and summaries are available. Automatic speaker identification is currently included in the Apple Silicon installation.

For a browser that supports screen sharing, quit Sinwa before starting this terminal command. The browser maintains its own local recording history.

```bash
"$HOME/Applications/Sinwa Dtype.app/Contents/MacOS/SinwaDtype" --browser
```

## Startup and removal on the development branch

The installer and `--check` still verify native speech libraries. Regular launches check required packages, bundled model files, FFmpeg and storage. The isolated transcription worker loads the speech libraries when needed.

Before removing the app, export meeting history and save audio and video separately. Quit Sinwa and move `~/Applications/Sinwa Dtype.app` to the Trash. This removes the bundled application and its models. The private runtime and diagnostic log stay in `~/Library/Application Support/SinwaDtype`. The default private runtime folder is `python-3.12-arm64` on Apple Silicon or `python-3.12-x86_64-torch-2.15.0` on Intel. If no installed copy needs it, the private runtime can be removed separately. Keep the web profile, optional engines in `~/.local/share/sinwa-dtype/asr` and Keychain entries for reuse, or remove saved keys in Settings before uninstalling. Browser mode stores its data in the selected browser profile.

## Troubleshooting

Run the application launcher with `--check` to check Python imports, FFmpeg and the installed model files. If the Finder launch fails, see `~/Library/Application Support/SinwaDtype/sinwa.log`. Sinwa uses port 8765 for a stable local origin, so close other Sinwa instances before opening another one.
