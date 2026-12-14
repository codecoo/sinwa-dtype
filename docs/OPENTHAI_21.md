# OpenThai 2.1 ASR Offline

OpenThai 2.1 is an optional engine for imported audio, video, and recorded meetings from Sinwa Dtype 0.1.17 Preview. Select Thai for Thai and mixed Thai–English audio, or English for English recordings. The decoder runs on CPU and loads about 3.24 GB of model weights into RAM. Dictation shortcuts and live captions use the bundled Paxa model. [Model card](https://huggingface.co/iapp/OpenThai2.1-ASR-Offline-20261212)

## Install and test

1. Open **Settings → Speech recognition** and select **OpenThai 2.1 ASR Offline**. Run the displayed commands to install the Transformers runtime in the add-on’s `packages` folder.
2. Download the model files into the `model` folder shown in Settings. Keep the publisher's license and notice with the weights. The pinned model repository contains the exact files listed below. [Model files](https://huggingface.co/iapp/OpenThai2.1-ASR-Offline-20261212/tree/dc71e78f9f5b7e216bae785a13dab3f11266dda7) · [OpenThai Community License 1.1](https://huggingface.co/iapp/OpenThai2.1-ASR-Offline-20261212/blob/dc71e78f9f5b7e216bae785a13dab3f11266dda7/LICENSE)
3. Select the input language, click **Check model files**, then run **Test transcription** with a short clip. Select **Use for file transcription** to use it for files and meetings.

| Required filename | Role |
|---|---|
| `model.safetensors` | Model weights |
| `config.json`, `generation_config.json` | Architecture and publisher decoding settings |
| `preprocessor_config.json` | Audio processing settings |
| `tokenizer.json`, `tokenizer_config.json` | Tokenizer |

If the Hugging Face CLI is installed, replace `PATH_TO_MODEL_FOLDER` with the folder shown in Settings and run this command.

```sh
hf download iapp/OpenThai2.1-ASR-Offline-20261212 model.safetensors config.json generation_config.json preprocessor_config.json tokenizer.json tokenizer_config.json LICENSE NOTICE --revision dc71e78f9f5b7e216bae785a13dab3f11266dda7 --local-dir "PATH_TO_MODEL_FOLDER"
```

Sinwa loads the downloaded checkpoint locally and uses the publisher’s generation settings. For long recordings, Sinwa splits audio into windows of up to 20 seconds and assigns timestamps by segment. Meetings use pyannote for speaker labels where supported.
