export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** The server couldn't be reached, so nothing is known about the request. */
export class OfflineError extends ApiError {
  constructor(message = "You're offline. Try again when you have signal.") {
    super(0, message);
  }
}

let onUnauthorized: () => void = () => {};
/** Called when any request finds that the login has expired. */
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  opts: { timeoutMs?: number; key?: string } = {}
): Promise<T> {
  // Only send a JSON content-type with a body: Fastify rejects an empty
  // body declared as JSON, which breaks bodiless DELETEs.
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.key) headers["Idempotency-Key"] = opts.key;

  // One bar of signal can leave a request hanging, so give up at some point.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), opts.timeoutMs ?? 20_000);
  let status: number;
  let text: string;
  try {
    const res = await fetch(`/api${path}`, {
      method,
      credentials: "include",
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: abort.signal,
    });
    status = res.status;
    text = await res.text();
  } catch {
    throw new OfflineError();
  } finally {
    clearTimeout(timer);
  }

  // The proxy answers these while the server restarts during a deploy.
  if (status >= 502 && status <= 504) {
    throw new OfflineError("Can't reach the server. Try again in a moment.");
  }
  if (status === 204) return undefined as T;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    // Not our server, e.g. a gym Wi-Fi sign-in page.
    throw new OfflineError();
  }
  if (status >= 400) {
    if (status === 401 && !path.startsWith("/auth/")) onUnauthorized();
    throw new ApiError(status, (data as { error?: string }).error ?? `Error ${status}`);
  }
  return data as T;
}
