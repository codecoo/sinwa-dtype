# Handy’s English speech models and download flow

Source reviewed at Handy commit `da0efb5e43273ce8bd5901362079726b9843d62d`. Sizes below are for the variants selected by the catalog, in decimal MB, before the app or runtime. [Pinned catalog](https://github.com/cjpais/Handy/blob/da0efb5e43273ce8bd5901362079726b9843d62d/src-tauri/src/catalog/catalog.json)

| Model | Coverage and mode | Size | Terms and Sinwa fit |
|---|---|---:|---|
| **Whisper Base English, Q8_0** | English only, batch | 84.9 MB | Handy catalog declares Apache-2.0. The first candidate to benchmark for a small English-only download. |
| **Whisper Small English, Q8_0** | English only, batch | 269.7 MB | Handy catalog declares Apache-2.0. Compare accuracy with Base English on the same recordings before offering it as an additional choice. |
| **Parakeet Unified English 0.6B, Q8_0** | English only, streaming | 731.4 MB | NVIDIA Open Model License. Consider only as an optional streaming experiment after testing memory and checking the separate model terms. |
| **Parakeet TDT 0.6B v3, Q8_0** | English and 24 other European languages, batch | 739.5 MB | CC BY 4.0. Additional European language coverage is its advantage for this product. Thai is absent from this variant’s catalog. |

Handy’s curated entries identify the upstream repository, revision, exact quantized file, byte length and SHA-256. The downloader stores an incomplete file separately and requests the remaining bytes with HTTP Range. It checks the returned offset and handles a server that restarts from byte zero. Size and SHA-256 are validated before finalization. [Downloader](https://github.com/cjpais/Handy/blob/da0efb5e43273ce8bd5901362079726b9843d62d/src-tauri/src/managers/model/download.rs#L219-L344)

Sinwa currently loads Whisper Small with Faster-Whisper/CTranslate2. Its model directory needs `model.bin`, `config.json`, `tokenizer.json` and `vocabulary.txt`. Handy’s GGUF files require a GGUF engine and cannot be installed by copying them into that folder. [Sinwa add-on loader](../sinwa/asr_addons.py)

For a future English-only option, compare **Paxa**, the current **Whisper Small with English forced**, and **Whisper Base English** first. To reuse the Faster-Whisper runtime, select a matching CTranslate2 English checkpoint and audit its own artifacts. To use Handy’s exact GGUF weights, first validate a compatible backend, Windows distribution terms and asset provenance. Measure English WER, names and numbers, cold/warm latency, RAM, disk and bandwidth with the same audio. Keep mixed Thai/English as a separate Paxa test group. Use opt-in downloads, show the size and terms, and retain a working model until a replacement passes integrity checks.

## Download verification

The pinned Whisper Base English Q8_0 URL responded with HTTP 206 and the expected `Content-Range` for a 32-byte request. The returned prefix identifies GGUF version 3. A separate full transfer was streamed through SHA-256 without saving the weights locally. It matched all **84,886,208 bytes** and the catalog SHA-256 `3b46ca40bccbf7609c68d88a36d96077a04ca7c87f2060ede06f129fac3e7652`. These checks verify transfer and artifact integrity. Model execution and accuracy with this GGUF variant remain to be tested. [Verified pinned asset](https://huggingface.co/handy-computer/whisper-base.en-gguf/blob/cf0804db15fb341d00c9274b90da9cbb4fe2e5c6/whisper-base.en-Q8_0.gguf)
