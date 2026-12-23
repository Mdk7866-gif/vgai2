import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL;
const INVALID_TOKEN = "Invalid or expired authentication token";
const refreshes = new Map<string, Promise<string | null>>();
const paidImagePaths = new Set([
  "/projects/image/generate_and_save",
  "/projects/image/regenerate_and_save",
  "/projects/image/generate_thumbnail_and_save",
]);

export class ApiRequestError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = "ApiRequestError";
  }
}

function recoverToken(rejected: Session) {
  const token = rejected.access_token;
  const pending = refreshes.get(token);
  if (pending) return pending;

  const refresh = (async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session || data.session.user.id !== rejected.user.id) return null;
    // Another request or Supabase's own auto-refresh may have already fixed it.
    if (data.session.access_token !== token) return data.session.access_token;

    const { data: refreshed } = await supabase.auth.refreshSession();
    const next = refreshed.session;
    return next && next.user.id === rejected.user.id && next.access_token !== token ? next.access_token : null;
  })().catch(() => null).finally(() => refreshes.delete(token));

  refreshes.set(token, refresh);
  return refresh;
}

export async function authFetch(path: string, options: RequestInit = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const send = (token?: string) => {
    const headers = new Headers(options.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return fetch(`${BACKEND_URL}${path}`, { ...options, headers });
  };

  let res = await send(session?.access_token);
  let body = res.ok ? null : await res.json().catch(() => null);
  // This exact 401 comes from the auth dependency, before the route runs or
  // reserves credits. Never replay gateway errors or one-shot request bodies.
  if (session && res.status === 401 && body?.detail === INVALID_TOKEN && !(options.body instanceof ReadableStream)) {
    options.signal?.throwIfAborted();
    const token = await recoverToken(session);
    options.signal?.throwIfAborted();
    if (token) {
      res = await send(token);
      body = res.ok ? null : await res.json().catch(() => null);
    }
  }

  if (!res.ok) {
    if (res.status === 403 && body?.detail?.code === "ACCESS_REVOKED") {
      // AuthContext owns the actual sign-out (it already has the supabase
      // client and session state) -- this just raises the flag. Dispatched
      // on window rather than passed through a callback since authFetch is
      // called from dozens of unrelated call sites with no context access.
      // mode/reason ride along so AccessRevokedModal can explain *why*, not
      // just show a generic "revoked" message -- see backend's
      // access_control.py::enforce_access for what populates them.
      window.dispatchEvent(
        new CustomEvent("vgai:access-revoked", {
          detail: { mode: body.detail.mode ?? null, reason: body.detail.reason ?? null },
        })
      );
      throw new Error(body.detail.message ?? "Your access to vgAI2 has been revoked.");
    }

    if (typeof body?.detail?.code === "string" && typeof body.detail.message === "string") {
      throw new ApiRequestError(body.detail.message, body.detail.code);
    }
    const detail = typeof body?.detail === "string" ? body.detail : null;
    if (res.status === 401 && (detail === INVALID_TOKEN || (!session && detail === "Not authenticated"))) {
      throw new Error("Your session could not be restored. Please sign in again, then retry.");
    }
    if (!detail && paidImagePaths.has(path) && [502, 503, 504].includes(res.status)) {
      throw new Error("The server lost contact with image generation. Check the project for a saved image before retrying.");
    }
    throw new Error(detail ?? `Request failed (${res.status})`);
  }

  return res;
}
