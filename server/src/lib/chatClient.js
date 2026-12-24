import { config } from '../config.js';

export class ChatbotError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const UPSTREAM_CODES = {
  GEMINI_KEY_INVALID: 'AI_KEY_INVALID',
  GEMINI_UNAVAILABLE: 'AI_UNAVAILABLE',
  GEMINI_RATE_LIMITED: 'AI_RATE_LIMITED',
  GEMINI_TIMEOUT: 'AI_TIMEOUT',
};

const FRIENDLY = {
  AI_KEY_INVALID: 'The AI provider rejected the Gemini API key. Update GEMINI_API_KEY in the chatbot service.',
  AI_UNAVAILABLE: 'The AI provider is not reachable right now.',
  AI_RATE_LIMITED: 'The AI provider is rate limiting requests. Try again in a moment.',
  AI_TIMEOUT: 'The AI provider took too long to answer.',
};

/** Server-to-server call to the Python LangGraph microservice. */
export async function askChatbot({ message, history, profile, user, today }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50_000);
  let response;
  try {
    response = await fetch(`${config.chatbotUrl}/chat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-key': config.chatbotInternalKey,
      },
      body: JSON.stringify({
        message,
        history,
        profile,
        user: { firstName: user.fullName.split(' ')[0] },
        today,
      }),
      signal: controller.signal,
    });
  } catch (error) {
    const timedOut = error.name === 'AbortError';
    throw new ChatbotError(
      timedOut ? 'AI_TIMEOUT' : 'CHATBOT_UNAVAILABLE',
      timedOut ? FRIENDLY.AI_TIMEOUT : 'The chatbot service is offline.',
      timedOut ? 504 : 503,
    );
  } finally {
    clearTimeout(timer);
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const upstream = body?.error?.code ?? 'GEMINI_UNAVAILABLE';
    const code = UPSTREAM_CODES[upstream] ?? 'AI_UNAVAILABLE';
    throw new ChatbotError(code, FRIENDLY[code] ?? 'The AI service could not answer this question.', response.status === 429 ? 429 : 502);
  }

  const reply = typeof body?.reply === 'string' ? body.reply.trim() : '';
  if (!reply) throw new ChatbotError('AI_UNAVAILABLE', 'The AI service returned an empty answer.');

  return {
    reply,
    cta: sanitizeCta(body?.cta),
    toolCalls: Array.isArray(body?.toolCalls) ? body.toolCalls.filter((t) => typeof t === 'string').slice(0, 10) : [],
    provider: typeof body?.provider === 'string' ? body.provider : 'gemini',
    model: typeof body?.model === 'string' ? body.model : '',
    usage: {
      promptTokens: Number(body?.usage?.promptTokens) || 0,
      completionTokens: Number(body?.usage?.completionTokens) || 0,
    },
  };
}

const TABS = new Set(['overview', 'simulator', 'paydown', 'guard', 'audit', 'ask']);

/** The model never builds CTAs directly; still validate the service output. */
export function sanitizeCta(cta) {
  if (!cta || typeof cta !== 'object') return undefined;
  const tab = cta.tab;
  const label = typeof cta.label === 'string' ? cta.label.trim().slice(0, 60) : '';
  if (!TABS.has(tab) || !label) return undefined;
  const safe = { label, tab };
  if (Number.isFinite(cta.cash) && cta.cash > 0) safe.cash = Math.round(cta.cash);
  if (Number.isFinite(cta.extraPaydown) && cta.extraPaydown >= 0) safe.extraPaydown = Math.round(cta.extraPaydown);
  return safe;
}
