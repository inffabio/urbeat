import { TestBed } from '@angular/core/testing';
import { MercadoPagoBrickService } from './mercadopago-brick.service';
import type {
  MercadoPagoBrickCallbacks,
  MercadoPagoCardPaymentBrickCallbacks,
  MercadoPagoConstructor,
} from './mercadopago-sdk.types';

function createConstructor() {
  const unmount = jest.fn().mockResolvedValue(undefined);
  const create = jest.fn().mockResolvedValue({ unmount });
  const bricks = jest.fn().mockReturnValue({ create });
  const ctor = jest.fn().mockImplementation(() => ({ bricks })) as unknown as MercadoPagoConstructor;
  return { ctor, bricks, create, unmount };
}

describe('MercadoPagoBrickService', () => {
  let service: MercadoPagoBrickService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [MercadoPagoBrickService] });
    service = TestBed.inject(MercadoPagoBrickService);
  });

  afterEach(() => {
    delete window.MercadoPago;
    document.querySelectorAll('script#mercadopago-sdk-v2').forEach((script) => script.remove());
  });

  it('returns null without a public key or container', async () => {
    const { ctor } = createConstructor();
    window.MercadoPago = ctor;

    await expect(service.createPaymentBrick({ brick: 'payment', publicKey: '  ', containerId: 'mp-brick', amount: 10 }))
      .resolves.toBeNull();
    await expect(service.createPaymentBrick({ brick: 'payment', publicKey: 'pk', containerId: '', amount: 10 }))
      .resolves.toBeNull();
    expect(ctor).not.toHaveBeenCalled();
  });

  it('creates a card-only payment brick with the server-provided amount and payer', async () => {
    const { ctor, create, unmount } = createConstructor();
    window.MercadoPago = ctor;
    const callbacks: MercadoPagoBrickCallbacks = { onReady: jest.fn() };

    const controller = await service.createPaymentBrick({
      brick: 'payment',
      publicKey: 'pk-1',
      containerId: 'mp-brick',
      amount: 49.9,
      payerEmail: 'loja@urbeat.com',
      callbacks,
    });

    expect(controller).toEqual({ unmount });
    expect(ctor).toHaveBeenCalledWith('pk-1', { locale: 'pt-BR' });
    expect(create).toHaveBeenCalledWith('payment', 'mp-brick', {
      initialization: { amount: 49.9, payer: { email: 'loja@urbeat.com' } },
      customization: {
        paymentMethods: { creditCard: 'all' },
        visual: { style: { theme: 'default' } },
      },
      locale: 'pt-BR',
      callbacks,
    });
  });

  it('creates a dedicated card payment brick locked to credit card', async () => {
    const { ctor, create, unmount } = createConstructor();
    window.MercadoPago = ctor;
    const callbacks: MercadoPagoCardPaymentBrickCallbacks = { onReady: jest.fn() };

    const controller = await service.createPaymentBrick({
      brick: 'cardPayment',
      publicKey: 'pk-1',
      containerId: 'mp-brick',
      amount: 19.9,
      payerEmail: 'loja@urbeat.com',
      maxInstallments: 6,
      callbacks,
    });

    expect(controller).toEqual({ unmount });
    expect(create).toHaveBeenCalledWith('cardPayment', 'mp-brick', {
      initialization: { amount: 19.9, payer: { email: 'loja@urbeat.com' } },
      customization: {
        paymentMethods: {
          maxInstallments: 6,
          types: { excluded: ['debit_card', 'prepaid_card'] },
        },
        visual: { hideFormTitle: true, style: { theme: 'default' } },
      },
      locale: 'pt-BR',
      callbacks,
    });
  });

  it('defaults the card payment brick to 12 installments', async () => {
    const { ctor, create } = createConstructor();
    window.MercadoPago = ctor;

    await service.createPaymentBrick({
      brick: 'cardPayment',
      publicKey: 'pk-1',
      containerId: 'mp-brick',
      amount: 10,
    });

    expect(create.mock.calls[0][2].customization.paymentMethods.maxInstallments).toBe(12);
  });

  it('omits the payer when the server does not send an email', async () => {
    const { ctor, create } = createConstructor();
    window.MercadoPago = ctor;

    await service.createPaymentBrick({ brick: 'payment', publicKey: 'pk-1', containerId: 'mp-brick', amount: 10 });

    expect(create.mock.calls[0][2].initialization).toEqual({ amount: 10 });
  });

  it('resolves null when the SDK cannot be loaded', async () => {
    // No global and no script tag: the loader resolves null after the 10s timeout.
    jest.useFakeTimers();
    try {
      const pending = service.createPaymentBrick({
        brick: 'payment',
        publicKey: 'pk-1',
        containerId: 'mp-brick',
        amount: 10,
      });
      jest.advanceTimersByTime(10_000);
      await expect(pending).resolves.toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('resolves null when the brick runtime throws', async () => {
    const ctor = jest.fn().mockImplementation(() => ({
      bricks: () => ({
        create: () => {
          throw new Error('invalid container');
        },
      }),
    })) as unknown as MercadoPagoConstructor;
    window.MercadoPago = ctor;

    await expect(service.createPaymentBrick({
      brick: 'payment',
      publicKey: 'pk-1',
      containerId: 'missing',
      amount: 10,
    })).resolves.toBeNull();
  });
});
