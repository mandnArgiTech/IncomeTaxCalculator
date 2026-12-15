"""Run with: python -m ca_assistant"""

import os
from pathlib import Path


def _load_dotenv(path: Path = Path(".env")) -> None:
    """Read KEY=value lines from .env into the environment (existing variables win)."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()

from .app import main  # noqa: E402  (import after .env so settings apply)

main()
