"""Configuration for the Sure chatbot microservice."""

import os
import pathlib
from dataclasses import dataclass

from dotenv import load_dotenv

BASE_DIR = pathlib.Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str
    gemini_model: str
    internal_key: str


def get_settings() -> Settings:
    """Read settings on every call so tests and container env overrides apply."""
    return Settings(
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash",
        internal_key=os.getenv("CHATBOT_INTERNAL_KEY", "").strip(),
    )
