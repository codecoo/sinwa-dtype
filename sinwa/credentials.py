"""Access only the OS credential stores explicitly supported by Sinwa."""

import sys

SERVICE = "Sinwa Dtype text provider"


def system_store():
    try:
        if sys.platform == "win32":
            from keyring.backends.Windows import WinVaultKeyring as Backend
        elif sys.platform == "darwin":
            from keyring.backends.macOS import Keyring as Backend
        else:
            return None
        return Backend()
    except (ImportError, RuntimeError):
        return None
