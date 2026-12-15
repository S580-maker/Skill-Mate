/* Small HTTP boundary shared by session synchronization and future API callers. */
export interface RequestConfig {
  fetch?: typeof fetch;
  timeout?: number;
}

export interface ApiError extends Error {
  code: string;
  status: number;
}

export async function request(url: string | URL | Request, options: RequestInit = {}, { fetch: transport = globalThis.fetch, timeout = 15000 }: RequestConfig = {}): Promise<Response> {
  const callerSignal = options.signal || (url instanceof Request ? url.signal : null);
  const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
  return transport(url, { ...options, signal });
}

export async function json(url: string | URL | Request, options: RequestInit = {}, config?: RequestConfig): Promise<unknown> {
  const response = await request(url, options, config);
  if (response.status === 204) return null;
  const body: unknown = await response.json().catch(() => {
    if (response.ok) throw new Error("The server returned an unreadable response. Please try again.");
    return null;
  });
  if (!response.ok) {
    const details = (body && typeof body === "object" ? body : {}) as { error?: unknown; code?: unknown };
    const error: ApiError = Object.assign(new Error(typeof details.error === "string" ? details.error : "Your request could not be completed. Please try again."), {
      code: typeof details.code === "string" ? details.code : "", status: response.status,
    });
    throw error;
  }
  return body;
}
