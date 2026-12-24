"""LangChain chat model factory for Google Gemini."""

from langchain_google_genai import ChatGoogleGenerativeAI

from .config import get_settings
from .errors import ChatError


def get_llm() -> ChatGoogleGenerativeAI:
    settings = get_settings()
    if not settings.gemini_api_key:
        raise ChatError("GEMINI_KEY_INVALID", "GEMINI_API_KEY is not configured for the chatbot service.", 503)
    return ChatGoogleGenerativeAI(
        model=settings.gemini_model,
        google_api_key=settings.gemini_api_key,
        max_retries=1,
        timeout=45,
    )
