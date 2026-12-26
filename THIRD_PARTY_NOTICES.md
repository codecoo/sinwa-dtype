# Third-party notices and distribution inventory

Sinwa Dtype’s [MIT license](LICENSE) applies to original project code and documentation. The items below retain their own terms. Model access approval, use in the app and permission to redistribute are separate questions.

## Review of the development source

- **Project and site.** Sinwa is free to download and its source is available under MIT. The website's MIT and OFL copies match the source notices. The Sinwa logo and the included application screenshots represent Sinwa itself.
- **Built-in speech.** Paxa weights enable local recognition and pyannote weights enable meeting speaker diarization. Their staged notices name the authors and source and state that the weights are unmodified. The Windows staging script requires both notices and verifies the Paxa weight and config checksums. The macOS installer stages the project and third-party notices and obtains model assets separately according to its platform recipe.
- **Optional dependencies and services.** Model downloads, cloud text processing, and their terms are listed separately below. Microsoft's Edge WebView2 is a Windows system runtime used by the app. The packaged Qt WebEngine fallback is a separate component.
- **Windows installer review.** The build checks the exact Qt wheel and FFmpeg archive hashes. It inventories the native files and verifies them after an offline install. Exact corresponding source and build material for FFmpeg dependencies and the Chromium integration still need review before public redistribution. [Release verification](docs/RELEASE_VERIFICATION.md)
- **Pillow on Windows.** PyPI lists [GHSA-rr9w-vmjp-9cg9](https://osv.dev/vulnerability/GHSA-rr9w-vmjp-9cg9) for the pinned Pillow release and lists no fixed release. The app uses Pillow to open its bundled ICO and draw the recording overlay. The advisory concerns ImageMath operations, which the app does not call. The dependency finding remains open until a fixed wheel is available and verified.

## Materials in this source tree or staged for the installer

| Component | License and distribution notes |
|---|---|
| **Noto Sans Thai**, Thai and Latin WOFF2 subsets | SIL Open Font License 1.1. Copyright 2022 The Noto Project Authors. Both the app and landing page carry the [OFL notice](sinwa/web/fonts/OFL.txt). [Upstream](https://github.com/notofonts/thai) |
| **Paxa PoopeyASR 0.3.0**, Python code | Apache-2.0. The Windows runtime contains the upstream Python package and its metadata. [Repository](https://github.com/paxalabs/paxa-poopeyasr) · [Package](https://pypi.org/project/paxa-poopeyasr/0.3.0/) |
| **Paxa PoopeyASR 50M int8**, weights and configuration | CC BY-SA 4.0. Paxa Labs, unmodified publisher-distributed INT8 asset. The installer stages the supplied notice, license and weights together. The packaging script checks pinned hashes. [Model](https://huggingface.co/paxalabs/paxa-poopeyasr-50m) · [Terms](https://creativecommons.org/licenses/by-sa/4.0/) |
| **pyannote.audio 4.2.0**, Python code | MIT. [Repository](https://github.com/pyannote/pyannote-audio) · [Package](https://pypi.org/project/pyannote.audio/4.2.0/) |
| **pyannote Community-1**, weights and pipeline configuration | CC BY 4.0. The installer stages the original asset, notice and license together. Attribution to the pyannote.audio team, including Alexis Plaquet and Hervé Bredin. [Model at staged revision](https://huggingface.co/pyannote/speaker-diarization-community-1/tree/3533c8cf8e369892e6b79ff1bf80f7b0286a54ee) |
| **FFmpeg shared build** | The staging script selects the LGPL shared Windows x64 archive at FFmpeg revision `b017be31ff`, preserves the original archive notices and writes source/build references alongside the binaries. Review the complete corresponding source and third-party libraries for the exact build before redistribution. [Build](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-12-09-12-43) · [Source](https://github.com/FFmpeg/FFmpeg/tree/b017be31ff) · [FFmpeg legal notes](https://ffmpeg.org/legal.html) |
| **CPython 3.12 and Tcl/Tk** | Preserve the Python Software Foundation license and bundled notices, including Tcl/Tk permissive terms, when staging the private Windows runtime. [Python license](https://docs.python.org/3.12/license.html) · [Tcl/Tk license terms](https://www.tcl-lang.org/software/tcltk/license.html) |
| **Desktop and audio wheels** | `sounddevice` MIT, `soundcard` BSD-3-Clause, `pywebview` BSD-3-Clause, `pystray` LGPLv3, Pillow under its upstream permissive license. Keep wheel notices and review any bundled native libraries such as PortAudio. [Pinned requirements](requirements-windows.txt) |
| **keyring 25.6.0** | MIT. Offers optional API key storage in Windows Credential Manager and macOS Keychain. The pinned wheel contains the MIT notice. The packaged dependency inventory covers its separate wheels. [Upstream package](https://pypi.org/project/keyring/25.6.0/) |
| **PySide6 WebEngine runtime** | The Windows wheels declare LGPL-3.0-only, GPL-2.0-only or GPL-3.0-only. The installer preserves their wheel notices. Its notice set includes the LGPLv3 and GPLv3 texts, the Chromium license, and the LGPLv2.1 text from the Chromium source. The pinned DLL matches upstream WebEngine `6.140.0`, Chromium `140.0.7339.264`, and Chromium patch level `157.0.8103.50`. Complete corresponding source, build inputs, and third-party notices still need publisher confirmation. [Wheel metadata](https://pypi.org/project/PySide6-WebEngine/6.12.1.140/) · [Version-matched sources](windows/licenses/SOURCES.txt) · [Chromium license](windows/licenses/CHROMIUM-LICENSE.txt) · [Qt LGPL obligations](https://www.qt.io/licensing/open-source-lgpl-obligations) |
| **Transitive wheels** | Includes PyTorch CPU, NumPy, SciPy, SoundFile and their native dependencies, each under upstream terms. Declared wheel metadata can list several licenses. Follow the license and notices packaged with the exact wheel, including libraries such as libsndfile where present. |

The Windows build writes `THIRD-PARTY-INVENTORY.json` for Python distributions and `NATIVE-INVENTORY.json` for installed FFmpeg and Qt/Shiboken native binaries. CI uploads both alongside the exact installer checksum, FFmpeg source notice, and Qt wheel lock and LGPL/GPL texts. The package metadata and file hashes support review of the distribution materials against the tested installer.

The Windows dictation filter uses `webrtcvad-wheels==2.0.14`. Its MIT wrapper and bundled WebRTC code retain the license and notices included in the wheel. [Package](https://pypi.org/project/webrtcvad-wheels/2.0.14/)

## Optional or external components

| Component | Status |
|---|---|
| **Whisper Small in Settings** | User-installed `faster-whisper` and its CTranslate2 backend. Systran’s converted Small model declares MIT. This is a CTranslate2 model with separate files. [Package](https://github.com/SYSTRAN/faster-whisper) · [Weights](https://huggingface.co/Systran/faster-whisper-small) |
| **Lomasub-open Q4** | Optional Thai file and meeting transcription. [Model weights](https://huggingface.co/lomasub/lomasub-open/tree/a72b343410d960b3cc9698b517345ccd0eefc13c) declare Apache-2.0. [pywhispercpp 1.5.1](https://pypi.org/project/pywhispercpp/1.5.1/) and [whisper.cpp](https://github.com/ggml-org/whisper.cpp) use MIT. Users install these separately. Recheck notices and licenses before bundling. |
| **OpenThai 2.0 ASR** | The exact ONNX model repository declares OpenMDW 1.1. Sinwa also links to a separate external `engine.py`. The pinned source repository did not have a license file or a license grant at the top of that file during this review. Keep that runner out of Sinwa distributions until a license or permission is verified. [ONNX model](https://huggingface.co/iapp/OpenThai2.0-ASR-Streaming-ONNX) · [Pinned runner](https://github.com/sirasit-b/openthai-asr-desktop/blob/96862b0ffa483ba403a17fefe17b02eb43770457/openthai_asr/engine.py) |
| **OpenThai 2.1 ASR Offline** | User-installed weights under OpenThai Community License 1.1, which has separate commercial-use terms. The user-installed Transformers runtime is Apache-2.0. [Model license](https://huggingface.co/iapp/OpenThai2.1-ASR-Offline-20261212/blob/dc71e78f9f5b7e216bae785a13dab3f11266dda7/LICENSE) · [Transformers license](https://github.com/huggingface/transformers/blob/v4.57.6/LICENSE) |
| **Gemma 4 E2B LiteRT** | User-installed LiteRT-LM. The specific Gemma 4 E2B LiteRT model repository and LiteRT-LM API declare Apache-2.0. This audit does not assign the same terms to other Gemma versions. [Model](https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm) · [Runtime](https://github.com/google-ai-edge/LiteRT-LM) |
| **Handy** | MIT, copyright © 2025 CJ Pais. Reviewed as a design and implementation reference. No Handy source or weights were added to Sinwa in this work. Handy’s model catalog licenses each artifact separately. [Handy license](https://github.com/cjpais/Handy/blob/da0efb5e43273ce8bd5901362079726b9843d62d/LICENSE) · [English model review](docs/HANDY_ENGLISH_MODELS.md) |
| **Ollama, OpenAI, OpenRouter and Hugging Face** | Optional external software, services or download sources. Their service terms and any remotely used or downloaded models keep their own terms. |
| **Development tools** | Playwright (Apache-2.0) and GitHub Actions are used to build or test the project. Chromium used for automated tests is not shipped as the test browser in Sinwa. Qt WebEngine has its own Chromium redistribution review above. |

The landing page’s logo is original Sinwa artwork. Screenshots were captured from Sinwa with sample text. The site serves its images and fonts locally.

## Supplemental notice for primePy 1.3

The audited development wheel declares MIT but did not include a license file. Keep the upstream [primePy license notice](https://github.com/janaindrajit/primePy/blob/7a4dcd1c8870f06fb34cba4bbadb2198a3a169e4/LICENSE) with this package if it appears in the Windows runtime inventory.

```text
MIT License

Copyright (c) 2018 Indrajit Jana

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

```
