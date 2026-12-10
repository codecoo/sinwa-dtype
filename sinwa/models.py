"""Check Hugging Face access from the same environment as the app."""

import argparse
import sys
from pathlib import Path

PAXA_REPO = "paxalabs/paxa-poopeyasr-50m"
PYANNOTE_REPO = "pyannote/speaker-diarization-community-1"


BUNDLED_MODELS = Path(__file__).resolve().parents[1] / "models"
MODEL_FILES = {
    "paxa": ("config.json", "model.int8.safetensors"),
    "community-1": ("config.yaml", "embedding/pytorch_model.bin",
                    "segmentation/pytorch_model.bin", "plda/plda.npz", "plda/xvec_transform.npz"),
}


def bundled_model(name):
    directory = BUNDLED_MODELS / name
    if all((directory / file).is_file() for file in MODEL_FILES[name]):
        return directory
    return None


def access_help(repo):
    return (
        f"เปิด https://huggingface.co/{repo} ด้วยบัญชีที่ใช้สร้าง token "
        "และกดยอมรับเงื่อนไข ตรวจสิทธิ์อ่านของ token แล้วรัน hf auth login"
    )


def check_access(meetings):
    from huggingface_hub import get_hf_file_metadata, get_token, hf_hub_url, whoami
    from huggingface_hub.errors import GatedRepoError, HfHubHTTPError, OfflineModeIsEnabled

    token = get_token()
    if not token:
        print("ยังไม่ได้ล็อกอิน Hugging Face ให้รัน hf auth login", file=sys.stderr)
        return 1
    try:
        whoami(token=token)
    except HfHubHTTPError as error:
        if getattr(error.response, "status_code", None) in (401, 403):
            print("Hugging Face ไม่ยอมรับ token ให้ตรวจ HF_TOKEN หรือรัน hf auth login ใหม่", file=sys.stderr)
            return 1
        print("Hugging Face ตอบกลับผิดพลาดระหว่างตรวจบัญชี", file=sys.stderr)
        return 1
    except (OfflineModeIsEnabled, OSError):
        print("เชื่อมต่อ Hugging Face ไม่ได้ ให้ตรวจอินเทอร์เน็ตและ HF_HUB_OFFLINE", file=sys.stderr)
        return 1

    repositories = [(PAXA_REPO, "config.json")]
    if meetings:
        repositories.append((PYANNOTE_REPO, "config.yaml"))
    failed = False
    for repo, config in repositories:
        try:
            get_hf_file_metadata(hf_hub_url(repo, config), token=token)
        except (GatedRepoError, HfHubHTTPError) as error:
            denied = isinstance(error, GatedRepoError) or getattr(error.response, "status_code", None) in (401, 403, 404)
            print(access_help(repo) if denied else f"{repo}: Hugging Face ตอบกลับผิดพลาด", file=sys.stderr)
            failed = True
        except (OfflineModeIsEnabled, OSError, ValueError):
            print(f"{repo}: ตรวจไฟล์ไม่ได้ ให้ตรวจเครือข่ายและ HF_HUB_OFFLINE", file=sys.stderr)
            failed = True
        else:
            print(f"{repo}: เข้าถึงไฟล์ตรวจสอบได้")
    return int(failed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--meetings", action="store_true", help="Also check pyannote Community-1")
    return check_access(parser.parse_args().meetings)


if __name__ == "__main__":
    sys.exit(main())
