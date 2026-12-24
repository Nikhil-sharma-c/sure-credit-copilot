"""Error types and mapping of provider exceptions to stable API error codes."""


class ChatError(Exception):
    def __init__(self, code: str, message: str, status: int = 502):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def classify_provider_error(exc: Exception) -> ChatError:
    text = f"{type(exc).__name__} {exc}".lower()
    if (
        "api key not valid" in text
        or "api_key_invalid" in text
        or "api key expired" in text
        or "api key is invalid" in text
        or ("permission_denied" in text and "api key" in text)
    ):
        return ChatError(
            "GEMINI_KEY_INVALID",
            "Gemini rejected the API key. Update GEMINI_API_KEY for the chatbot service.",
            502,
        )
    if "429" in text or "resource_exhausted" in text or "rate limit" in text or "quota exceeded" in text:
        return ChatError("GEMINI_RATE_LIMITED", "The AI provider is rate limiting requests. Try again shortly.", 503)
    if "timeout" in text or "timed out" in text or "deadline" in text:
        return ChatError("GEMINI_TIMEOUT", "The AI provider took too long to answer.", 504)
    return ChatError("GEMINI_UNAVAILABLE", "The AI provider could not complete the request.", 502)
