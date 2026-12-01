import type { MercadoPagoConstructor } from './mercadopago-sdk.types';

/** Script id lets a second loader reuse an in-flight tag instead of downloading it twice. */
export const MERCADO_PAGO_SDK_SCRIPT_ID = 'mercadopago-sdk-v2';
/** Browser SDK entry point; the public key is passed to the constructor, never to the URL. */
export const MERCADO_PAGO_SDK_SCRIPT_SRC = 'https://sdk.mercadopago.com/js/v2';
/** A blocked or slow script must resolve `null` instead of hanging the payment panel. */
export const MERCADO_PAGO_SDK_TIMEOUT_MS = 10_000;

export interface MercadoPagoSdkLoadOptions {
  readonly timeoutMs?: number;
  /** Injectable for tests and non-browser renderers; defaults to the global document. */
  readonly document?: Document | null;
}

/**
 * Loads the Mercado Pago JS SDK once per loader instance.
 *
 * Behaviour mirrors `FacebookSdkLoader`:
 * - without a usable `document` (SSR/tests) it resolves `null` immediately;
 * - concurrent calls share the same promise and the script tag is inserted once;
 * - an already-present script tag is reused;
 * - timeout and script error resolve `null` (never reject), so a third-party
 *   outage cannot break the subscription page;
 * - a failed attempt is not cached, allowing a later retry on the next visit.
 */
export class MercadoPagoBrickLoader {
  private pending: Promise<MercadoPagoConstructor | null> | null = null;

  constructor(
    private readonly documentRef: Document | null = typeof document === 'undefined'
      ? null
      : document,
  ) {}

  load(options: MercadoPagoSdkLoadOptions = {}): Promise<MercadoPagoConstructor | null> {
    if (this.pending) return this.pending;

    const doc = options.document === undefined ? this.documentRef : options.document;
    const win = doc?.defaultView ?? null;
    if (!doc || !win) return Promise.resolve(null);

    const timeoutMs = normalizeTimeout(options.timeoutMs);
    /** Only a tag this loader injected is removed on failure; a tag from another integration is left alone. */
    let createdScript: HTMLScriptElement | null = null;

    const promise = new Promise<MercadoPagoConstructor | null>((resolve) => {
      let settled = false;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

      const finish = (sdk: MercadoPagoConstructor | null): void => {
        if (settled) return;
        settled = true;
        if (timeoutHandle !== null) clearTimeout(timeoutHandle);
        // A tag that errored or timed out can never fire again; leaving it in the
        // DOM would make every retry wait the full timeout before failing.
        if (!sdk) createdScript?.remove();
        resolve(sdk);
      };

      timeoutHandle = setTimeout(() => finish(null), timeoutMs);

      // Another integration already loaded the SDK: reuse it without a new script.
      if (typeof win.MercadoPago === 'function') {
        finish(win.MercadoPago);
        return;
      }

      // The script may already be in flight (same page, same id). Reusing it keeps a
      // single instance and avoids duplicate initialization of the Brick runtime.
      const existing = doc.getElementById(MERCADO_PAGO_SDK_SCRIPT_ID) as HTMLScriptElement | null;
      const attach = (script: HTMLScriptElement): void => {
        script.addEventListener('load', () => {
          finish(typeof win.MercadoPago === 'function' ? win.MercadoPago : null);
        });
        script.addEventListener('error', () => finish(null));
      };

      if (existing) {
        attach(existing);
        return;
      }

      const script = doc.createElement('script');
      script.id = MERCADO_PAGO_SDK_SCRIPT_ID;
      script.src = MERCADO_PAGO_SDK_SCRIPT_SRC;
      script.async = true;
      // Avoid leaking the seller's page URL to the payment provider via Referer.
      script.referrerPolicy = 'no-referrer';
      attach(script);
      (doc.head ?? doc.body ?? doc.documentElement).appendChild(script);
      createdScript = script;
    });

    this.pending = promise;
    void promise.then((sdk) => {
      // Do not cache failures: a blocked network or a transient timeout must not
      // disable the Brick for the rest of the session.
      if (!sdk && this.pending === promise) this.pending = null;
    });

    return promise;
  }
}

function normalizeTimeout(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return MERCADO_PAGO_SDK_TIMEOUT_MS;
  }
  return value;
}
