import os, sys
from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI
load_dotenv()
key = os.environ.get("GEMINI_API_KEY", "")
print("key present:", bool(key), "len:", len(key))
for model in [os.environ.get("GEMINI_MODEL", "gemini-2.5-flash"), "gemini-flash-latest", "gemini-2.0-flash"]:
    try:
        llm = ChatGoogleGenerativeAI(model=model, google_api_key=key, temperature=0)
        res = llm.invoke("Reply with exactly: OK")
        print(model, "->", repr(res.content)[:200])
        break
    except Exception as e:
        print(model, "FAILED:", type(e).__name__, str(e)[:300])
