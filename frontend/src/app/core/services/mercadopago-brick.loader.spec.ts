import {
  MERCADO_PAGO_SDK_SCRIPT_ID,
  MERCADO_PAGO_SDK_SCRIPT_SRC,
  MERCADO_PAGO_SDK_TIMEOUT_MS,
  MercadoPagoBrickLoader,
} from './mercadopago-brick.loader';
import type { MercadoPagoConstructor } from './mercadopago-sdk.types';

function scriptTags(): HTMLScriptElement[] {
  return Array.from(document.querySelectorAll<HTMLScriptElement>(`script#${MERCADO_PAGO_SDK_SCRIPT_ID}`));
}

function removeScriptTags(): void {
  scriptTags().forEach((script) => script.remove());
}

/** Minimal stand-in for the SDK global: only the shape the loader returns. */
function createConstructor(): MercadoPagoConstructor {
  return class {
    bricks() {
      return { create: jest.fn() };
    }
  } as unknown as MercadoPagoConstructor;
}

describe('MercadoPagoBrickLoader', () => {
  afterEach(() => {
    removeScriptTags();
    delete window.MercadoPago;
    jest.useRealTimers();
  });

  it('does not touch the DOM without a document (SSR/non-browser)', async () => {
    await expect(new MercadoPagoBrickLoader(null).load()).resolves.toBeNull();
    await expect(new MercadoPagoBrickLoader(document).load({ document: null })).resolves.toBeNull();

    expect(scriptTags()).toHaveLength(0);
  });

  it('inserts the SDK script once and reuses the pending promise', async () => {
    jest.useFakeTimers();
    const loader = new MercadoPagoBrickLoader(document);

    const first = loader.load();
    const second = loader.load();

    expect(scriptTags()).toHaveLength(1);
    expect(scriptTags()[0].src).toBe(MERCADO_PAGO_SDK_SCRIPT_SRC);
    expect(scriptTags()[0].async).toBe(true);
    expect(scriptTags()[0].referrerPolicy).toBe('no-referrer');
    expect(second).toBe(first);

    jest.advanceTimersByTime(MERCADO_PAGO_SDK_TIMEOUT_MS);
    await expect(first).resolves.toBeNull();
  });

  it('reuses an already loaded SDK without injecting a script', async () => {
    const loader = new MercadoPagoBrickLoader(document);
    const ctor = createConstructor();
    window.MercadoPago = ctor;

    await expect(loader.load()).resolves.toBe(ctor);
    expect(scriptTags()).toHaveLength(0);
  });

  it('resolves the SDK once the script fires load', async () => {
    const loader = new MercadoPagoBrickLoader(document);
    const ctor = createConstructor();

    const pending = loader.load();
    window.MercadoPago = ctor;
    scriptTags()[0].dispatchEvent(new Event('load'));

    await expect(pending).resolves.toBe(ctor);
  });

  it('resolves null when the script loads without populating the global', async () => {
    const loader = new MercadoPagoBrickLoader(document);

    const pending = loader.load();
    scriptTags()[0].dispatchEvent(new Event('load'));

    await expect(pending).resolves.toBeNull();
    expect(scriptTags()).toHaveLength(0);
  });

  it('resolves null and removes its own tag when the script fails', async () => {
    const loader = new MercadoPagoBrickLoader(document);

    const pending = loader.load();
    scriptTags()[0].dispatchEvent(new Event('error'));

    await expect(pending).resolves.toBeNull();
    expect(scriptTags()).toHaveLength(0);
  });

  it('resolves null on timeout and removes its own tag', async () => {
    jest.useFakeTimers();
    const loader = new MercadoPagoBrickLoader(document);

    const pending = loader.load({ timeoutMs: 50 });
    jest.advanceTimersByTime(50);

    await expect(pending).resolves.toBeNull();
    expect(scriptTags()).toHaveLength(0);
  });

  it('retries with a fresh script after a failed attempt', async () => {
    const loader = new MercadoPagoBrickLoader(document);

    const failed = loader.load();
    scriptTags()[0].dispatchEvent(new Event('error'));
    await expect(failed).resolves.toBeNull();

    const retry = loader.load();
    expect(scriptTags()).toHaveLength(1);

    const ctor = createConstructor();
    window.MercadoPago = ctor;
    scriptTags()[0].dispatchEvent(new Event('load'));

    await expect(retry).resolves.toBe(ctor);
  });

  it('leaves a tag injected by another integration in place on failure', async () => {
    const existing = document.createElement('script');
    existing.id = MERCADO_PAGO_SDK_SCRIPT_ID;
    document.head.appendChild(existing);

    const loader = new MercadoPagoBrickLoader(document);
    const pending = loader.load();
    existing.dispatchEvent(new Event('error'));

    await expect(pending).resolves.toBeNull();
    expect(scriptTags()).toHaveLength(1);
    expect(scriptTags()[0]).toBe(existing);
  });
});
