/**
 * Message from an HTTP error body. The API's `ProblemDetailsMiddleware` rewrites every 4xx/5xx into
 * `application/problem+json`, so the controller's text arrives as `detail`; a plain string body is
 * still possible from a proxy or an older deployment.
 *
 * Lives in its own module because both the printing service and the Wi-Fi adapter need it, and the
 * service already imports the adapter through the registry.
 */
export function httpErrorMessage(error: unknown): string | null {
  const body = (error as { error?: unknown } | null)?.error;
  if (typeof body === 'string' && body.trim().length > 0) return body.trim();

  const problem = body as { detail?: unknown; message?: unknown; error?: unknown } | undefined;
  for (const candidate of [problem?.detail, problem?.message, problem?.error]) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate.trim();
  }

  return null;
}
