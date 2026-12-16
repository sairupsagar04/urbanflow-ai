/**
 * Auth client. Access token lives in memory only (never localStorage,
 * so XSS cannot exfiltrate a long-lived credential); the refresh token
 * is an httpOnly cookie the browser sends to /api/v1/auth/*.
 */
export interface SessionUser {
  id: number;
  email: string;
  displayName: string;
  role: 'operator' | 'engineer' | 'admin';
}

let accessToken: string | null = null;
let currentUser: SessionUser | null = null;
const listeners = new Set<() => void>();

export function getAccessToken(): string | null {
  return accessToken;
}
export function getUser(): SessionUser | null {
  return currentUser;
}
export function subscribeAuth(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function setSession(token: string | null, user: SessionUser | null) {
  accessToken = token;
  currentUser = user;
  listeners.forEach((fn) => fn());
}

export async function login(email: string, password: string): Promise<SessionUser> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error?.message ?? `Login failed (${res.status})`);
  }
  setSession(body.accessToken, body.user);
  return body.user;
}

/** Try to restore a session from the refresh cookie on page load. */
export async function restoreSession(): Promise<SessionUser | null> {
  try {
    const res = await fetch('/api/v1/auth/refresh', { method: 'POST' });
    if (!res.ok) return null;
    const body = await res.json();
    setSession(body.accessToken, body.user);
    return body.user;
  } catch {
    return null;
  }
}

export async function logout(): Promise<void> {
  await fetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
  setSession(null, null);
}

/** Authenticated fetch with one refresh-and-retry on 401. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const doFetch = () =>
    fetch(path, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        ...(init.headers ?? {}),
      },
    });
  let res = await doFetch();
  if (res.status === 401 && accessToken) {
    const restored = await restoreSession();
    if (restored) res = await doFetch();
    else setSession(null, null);
  }
  return res;
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
  }
  return body as T;
}
