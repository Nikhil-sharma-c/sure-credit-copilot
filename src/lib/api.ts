import type {
  AdminAccounting,
  AuthResponse,
  ChatMessage,
  ChatSendResponse,
  Persona,
  RegisterPayload,
  UpdateMePayload,
  User,
  UserEvent,
} from '../types';

const API_BASE = '/api';

let accessToken: string | null = null;
let refreshPromise: Promise<boolean> | null = null;
let sessionExpiredHandler: (() => void) | null = null;

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const setAccessToken = (token: string | null) => {
  accessToken = token;
};

export const setSessionExpiredHandler = (handler: (() => void) | null) => {
  sessionExpiredHandler = handler;
};

interface RequestOptions {
  method?: string;
  body?: unknown;
  noRetry?: boolean;
}

async function parseError(response: Response): Promise<ApiError> {
  let payload: { error?: { code?: string; message?: string; fields?: Record<string, string> } } | null = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const error = payload?.error;
  return new ApiError(
    response.status,
    error?.code ?? 'REQUEST_FAILED',
    error?.message ?? `Request failed with status ${response.status}.`,
    error?.fields,
  );
}

async function rawFetch(path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    return await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check that the API is running and try again.');
  }
}

/** Exchange the httpOnly refresh cookie for a new access token. Single-flight. */
export function refreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'same-origin' });
        if (!response.ok) {
          accessToken = null;
          return false;
        }
        const data = (await response.json()) as { accessToken?: string };
        accessToken = data.accessToken ?? null;
        return Boolean(accessToken);
      } catch {
        accessToken = null;
        return false;
      }
    })().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response = await rawFetch(path, options);
  if (response.status === 401 && !options.noRetry) {
    const refreshed = await refreshSession();
    if (refreshed) {
      response = await rawFetch(path, options);
    } else {
      accessToken = null;
      sessionExpiredHandler?.();
    }
  }
  if (!response.ok) throw await parseError(response);
  return (await response.json()) as T;
}

export const api = {
  auth: {
    login: (email: string, password: string) =>
      request<AuthResponse>('/auth/login', { method: 'POST', body: { email, password }, noRetry: true }),
    register: (payload: RegisterPayload) =>
      request<AuthResponse>('/auth/register', { method: 'POST', body: payload, noRetry: true }),
    logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST', noRetry: true }),
    logoutAll: () => request<{ ok: boolean }>('/auth/logout-all', { method: 'POST' }),
  },
  me: {
    get: () => request<{ user: User }>('/me'),
    update: (payload: UpdateMePayload) => request<{ user: User }>('/me', { method: 'PATCH', body: payload }),
    changePassword: (currentPassword: string, newPassword: string) =>
      request<{ ok: boolean; message: string }>('/me/password', {
        method: 'POST',
        body: { currentPassword, newPassword },
        noRetry: true,
      }),
    activity: () => request<{ events: UserEvent[] }>('/me/activity'),
  },
  profiles: {
    list: () => request<{ profiles: Persona[] }>('/profiles'),
  },
  chat: {
    history: (profileId: string) =>
      request<{ messages: ChatMessage[] }>(`/chat/history?profileId=${encodeURIComponent(profileId)}`),
    clear: (profileId: string) =>
      request<{ ok: boolean; cleared: number }>(`/chat/history?profileId=${encodeURIComponent(profileId)}`, {
        method: 'DELETE',
      }),
    send: (profileId: string, message: string) =>
      request<ChatSendResponse>('/chat', { method: 'POST', body: { profileId, message } }),
  },
  events: {
    /** Fire-and-forget product accounting event. */
    log: (action: string, payload: Record<string, unknown>) => {
      if (!accessToken) return;
      void rawFetch('/events', { method: 'POST', body: { action, payload } }).catch(() => undefined);
    },
  },
  admin: {
    accounting: () => request<AdminAccounting>('/admin/accounting'),
    updateUser: (id: string, patch: { role?: 'user' | 'admin'; active?: boolean }) =>
      request<{ user: User }>(`/admin/users/${id}`, { method: 'PATCH', body: patch }),
  },
};
