import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { asapScheduler, observeOn, of, throwError } from 'rxjs';
import { SystemParameterService } from '../../core/services/system-parameter.service';
import { SystemParameter } from '../../shared/models/system-parameter.model';
import { AdminSettingsPageComponent } from './admin-settings-page.component';

function parameter(overrides: Partial<SystemParameter> = {}): SystemParameter {
  return {
    id: 'id',
    key: 'Store.DefaultDeliveryFee',
    value: '19.90',
    type: 'Decimal',
    group: 'Business',
    description: 'Taxa de entrega padrão',
    createdAtUtc: '2026-01-01T00:00:00Z',
    updatedAtUtc: null,
    maxLength: 18,
    display: 'currency',
    unit: null,
    minValue: 0,
    maxValue: 1000000,
    isReadOnly: false,
    requiresConfirmation: false,
    isSecret: false,
    ...overrides,
  };
}

/** Business-only payload, mirroring the server's business catalog. */
const PARAMETERS: SystemParameter[] = [
  parameter(),
  parameter({
    key: 'Order.CodePrefix',
    value: 'URB-',
    type: 'String',
    display: 'text',
    maxLength: 20,
    minValue: null,
    maxValue: null,
    description: 'Prefixo do código do pedido',
  }),
  parameter({
    key: 'Customer.MaxAddresses',
    value: '3',
    type: 'Int32',
    display: 'integer',
    unit: 'endereços',
    maxLength: 11,
    minValue: 1,
    maxValue: 50,
    description: 'Máximo de endereços por cliente',
  }),
  parameter({
    key: 'Subscription.DueSoonDays',
    value: '3',
    type: 'Int32',
    display: 'integer',
    unit: 'dias',
    maxLength: 11,
    minValue: 0,
    maxValue: 365,
    description: 'Dias antes do vencimento para notificar',
  }),
  parameter({
    key: 'Subscription.Description',
    value: 'Assinatura urbeat',
    type: 'String',
    display: 'text',
    maxLength: 200,
    minValue: null,
    maxValue: null,
    description: 'Descrição da assinatura',
  }),
  parameter({
    key: 'Payment.MercadoPagoPixExpirationMinutes',
    value: '30',
    type: 'Int32',
    group: 'Payment',
    display: 'integer',
    unit: 'min',
    maxLength: 11,
    minValue: 0,
    maxValue: 43200,
    description: 'Validade do PIX da assinatura em minutos (0 = padrão de 24 h do gateway)',
  }),
];

describe('AdminSettingsPageComponent', () => {
  let fixture: ComponentFixture<AdminSettingsPageComponent>;
  let serviceMock: {
    list: jest.Mock;
    update: jest.Mock;
  };

  beforeEach(async () => {
    serviceMock = {
      list: jest.fn(() => of(PARAMETERS)),
      update: jest.fn((key: string, value: string) =>
        of({ ...PARAMETERS.find((item) => item.key === key)!, value }),
      ),
    };

    await TestBed.configureTestingModule({
      imports: [AdminSettingsPageComponent],
      providers: [
        provideRouter([]),
        { provide: SystemParameterService, useValue: serviceMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminSettingsPageComponent);
    fixture.detectChanges();
  });

  it('keeps settings dedicated to parameters and never renders the administrators surface', () => {
    expect(fixture.nativeElement.querySelector('app-admin-administrators-section')).toBeNull();

    const tabs = Array.from(
      fixture.nativeElement.querySelectorAll('.admin-section-tab'),
    ) as HTMLButtonElement[];

    // Settings no longer owns a section switcher: the administrators surface lives at
    // /admin/administradores and parameters are the only content of this page.
    expect(tabs).toHaveLength(0);
    expect(fixture.nativeElement.textContent).not.toContain('Administradores');
    expect(fixture.nativeElement.querySelectorAll('.admin-param').length).toBeGreaterThan(0);
    expect(serviceMock.list).toHaveBeenCalledTimes(1);
  });

  function rowFor(key: string): HTMLElement {
    const rows = Array.from(
      fixture.nativeElement.querySelectorAll('.admin-param'),
    ) as HTMLElement[];
    const row = rows.find(
      (item) => item.querySelector('.admin-param-key')?.textContent?.trim() === key,
    );
    if (!row) throw new Error(`Row not found for ${key}`);
    return row;
  }

  function inputFor(key: string): HTMLInputElement {
    return rowFor(key).querySelector('input') as HTMLInputElement;
  }

  function errorIn(key: string): HTMLElement | null {
    return rowFor(key).querySelector('.admin-param-error');
  }

  function feedbackText(): string {
    const feedback = fixture.nativeElement.querySelector('.admin-feedback') as HTMLElement | null;
    return feedback?.textContent?.trim() ?? '';
  }

  /**
   * Mirrors the API payload: `{ error: "<key>: <message>", key }`.
   *
   * The error is delivered asynchronously, like `HttpClient`. A synchronous error emission
   * settles `firstValueFrom` before the awaiting handler is attached; zone.js then flags the
   * promise as an uncaught rejection and the test fails even though the component handled it.
   */
  function apiError(message: string) {
    return throwError(() => ({ error: { error: message } })).pipe(observeOn(asapScheduler));
  }

  /**
   * Dispatches the draft synchronously on purpose.
   *
   * An `await` between the input event and the programmatic click leaves the click running in a
   * later microtask. zone.js then marks the mocked HTTP rejection as an uncaught rejection and
   * jest-circus fails the test, even though the component handled it. The real `HttpClient`
   * delivers the error from a macrotask, so awaiting here would not match production anyway.
   */
  function changeInput(key: string, value: string): void {
    const input = rowFor(key).querySelector('input') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function clickSave(key: string): Promise<void> {
    (rowFor(key).querySelector('button.admin-primary') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /**
   * The bulk save awaits one request per dirty row, so `whenStable` can resolve between rows.
   * Keep yielding while the component reports a save in flight; the guard bounds the loop so a
   * regression fails the test instead of hanging it.
   */
  async function clickSaveAll(): Promise<void> {
    (
      fixture.nativeElement.querySelector('.admin-summary .admin-primary') as HTMLButtonElement
    ).click();

    for (let attempt = 0; attempt < 50 && fixture.componentInstance.bulkSaving(); attempt++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }

    fixture.detectChanges();
  }

  it('renders only the business parameter group and a control per type', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Regras de negócio');
    expect(text).not.toContain('Segurança');
    expect(text).not.toContain('E-mail');
    expect(text).not.toContain('Cookies');
    expect(text).not.toContain('Uploads');
    expect(text).not.toContain('URLs e integrações');

    const currency = rowFor('Store.DefaultDeliveryFee').querySelector(
      'input',
    ) as HTMLInputElement;
    expect(currency.type).toBe('number');
    expect(currency.step).toBe('0.01');
    expect(currency.value).toBe('19.90');

    const integer = rowFor('Customer.MaxAddresses').querySelector(
      'input',
    ) as HTMLInputElement;
    expect(integer.type).toBe('number');
    expect(integer.step).toBe('1');

    const stringInput = rowFor('Order.CodePrefix').querySelector(
      'input',
    ) as HTMLInputElement;
    expect(stringInput.type).toBe('text');
    expect(stringInput.getAttribute('maxlength')).toBe('20');
  });

  it('surfaces the Mercado Pago PIX validity as an editable integer in the payment group', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Pagamentos');

    const row = rowFor('Payment.MercadoPagoPixExpirationMinutes');
    const input = row.querySelector('input') as HTMLInputElement;
    expect(input.type).toBe('number');
    expect(input.step).toBe('1');
    expect(input.getAttribute('min')).toBe('0');
    expect(input.getAttribute('max')).toBe('43200');
    expect(input.disabled).toBe(false);
    expect(row.textContent).toContain('30 min');
    expect(row.textContent).toContain('0 = padrão de 24 h');
  });

  it('shows the pt-BR hint while keeping the canonical value in the input', () => {
    const row = rowFor('Store.DefaultDeliveryFee');

    expect((row.querySelector('input') as HTMLInputElement).value).toBe('19.90');
    expect(row.textContent).toContain('R$ 19,90');
  });

  it('saves the canonical value and shows success feedback', async () => {
    changeInput('Store.DefaultDeliveryFee', '25.50');
    await clickSave('Store.DefaultDeliveryFee');

    expect(serviceMock.update).toHaveBeenCalledWith(
      'Store.DefaultDeliveryFee',
      '25.50',
      false,
    );
    expect(fixture.nativeElement.textContent).toContain(
      'Store.DefaultDeliveryFee atualizado.',
    );
    expect(
      (rowFor('Store.DefaultDeliveryFee').querySelector('input') as HTMLInputElement).value,
    ).toBe('25.50');
  });

  const PIX_KEY = 'Payment.MercadoPagoPixExpirationMinutes';
  const PIX_POLICY_MESSAGE =
    'Use 0 para o padrão do gateway (24 h) ou um valor entre 30 e 43200 minutos.';

  it('renders a server validation message inside the affected parameter row', async () => {
    serviceMock.update.mockReturnValue(apiError(`${PIX_KEY}: ${PIX_POLICY_MESSAGE}`));

    changeInput(PIX_KEY, '10');
    await clickSave(PIX_KEY);

    const inline = errorIn(PIX_KEY);
    expect(inline?.textContent?.trim()).toContain(PIX_POLICY_MESSAGE);
    expect(feedbackText()).not.toContain(PIX_POLICY_MESSAGE);
  });

  it('strips the parameter key prefix from the inline message', async () => {
    serviceMock.update.mockReturnValue(apiError(`${PIX_KEY}: ${PIX_POLICY_MESSAGE}`));

    changeInput(PIX_KEY, '10');
    await clickSave(PIX_KEY);

    const text = errorIn(PIX_KEY)?.textContent?.trim() ?? '';
    expect(text).toBe(PIX_POLICY_MESSAGE);
    expect(text).not.toContain(`${PIX_KEY}:`);
  });

  it('marks the invalid control with aria-invalid and references the error id', async () => {
    serviceMock.update.mockReturnValue(apiError(`${PIX_KEY}: ${PIX_POLICY_MESSAGE}`));

    changeInput(PIX_KEY, '10');
    await clickSave(PIX_KEY);

    const input = inputFor(PIX_KEY);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toContain(
      'error-parameter-Payment-MercadoPagoPixExpirationMinutes',
    );
    expect(input.getAttribute('aria-describedby')).toContain(
      'hint-parameter-Payment-MercadoPagoPixExpirationMinutes',
    );
    expect(errorIn(PIX_KEY)?.id).toBe(
      'error-parameter-Payment-MercadoPagoPixExpirationMinutes',
    );
  });

  it('clears the inline error as soon as the draft changes', async () => {
    serviceMock.update.mockReturnValue(apiError(`${PIX_KEY}: ${PIX_POLICY_MESSAGE}`));

    changeInput(PIX_KEY, '10');
    await clickSave(PIX_KEY);
    expect(errorIn(PIX_KEY)).not.toBeNull();

    changeInput(PIX_KEY, '45');

    expect(errorIn(PIX_KEY)).toBeNull();
    expect(inputFor(PIX_KEY).getAttribute('aria-invalid')).toBeNull();
  });

  it('does not leak an error from one parameter row to another', async () => {
    serviceMock.update.mockReturnValue(
      apiError('Customer.MaxAddresses: O valor deve estar entre 1 e 50.'),
    );

    changeInput('Customer.MaxAddresses', '0');
    await clickSave('Customer.MaxAddresses');

    expect(errorIn('Customer.MaxAddresses')?.textContent).toContain(
      'O valor deve estar entre 1 e 50.',
    );
    expect(errorIn('Store.DefaultDeliveryFee')).toBeNull();
  });

  it('puts each saveAll failure on its own row and summarizes the failed keys at the top', async () => {
    serviceMock.update.mockImplementation((key: string) => {
      if (key === 'Customer.MaxAddresses') {
        return apiError('Customer.MaxAddresses: O valor deve estar entre 1 e 50.');
      }
      if (key === 'Store.DefaultDeliveryFee') {
        return apiError('Store.DefaultDeliveryFee: O valor deve ser maior que zero.');
      }
      throw new Error(`Unexpected update for ${key}`);
    });

    changeInput('Customer.MaxAddresses', '0');
    changeInput('Store.DefaultDeliveryFee', '0');
    await clickSaveAll();

    expect(errorIn('Customer.MaxAddresses')?.textContent).toContain('entre 1 e 50');
    expect(errorIn('Store.DefaultDeliveryFee')?.textContent).toContain('maior que zero');
    expect(errorIn('Customer.MaxAddresses')?.textContent).not.toContain('maior que zero');

    const summary = feedbackText();
    expect(summary).toContain('Customer.MaxAddresses');
    expect(summary).toContain('Store.DefaultDeliveryFee');
    expect(summary).toContain('Nenhum parâmetro foi salvo');
  });

  it('regression: PIX 10 is rejected inline and 45 persists with success feedback', async () => {
    serviceMock.update
      .mockReturnValueOnce(apiError(`${PIX_KEY}: ${PIX_POLICY_MESSAGE}`))
      .mockReturnValueOnce(of({ ...PARAMETERS.find((item) => item.key === PIX_KEY)!, value: '45' }));

    changeInput(PIX_KEY, '10');
    await clickSave(PIX_KEY);
    expect(errorIn(PIX_KEY)?.textContent?.trim()).toBe(PIX_POLICY_MESSAGE);
    expect(inputFor(PIX_KEY).value).toBe('10');
    expect(feedbackText()).not.toContain('atualizado');

    changeInput(PIX_KEY, '45');
    await clickSave(PIX_KEY);

    expect(errorIn(PIX_KEY)).toBeNull();
    expect(inputFor(PIX_KEY).value).toBe('45');
    expect(feedbackText()).toContain(`${PIX_KEY} atualizado.`);
  });

  it('exposes the inline error as a non-focusable alert without changing tab order', async () => {
    serviceMock.update.mockReturnValue(apiError(`${PIX_KEY}: ${PIX_POLICY_MESSAGE}`));

    changeInput(PIX_KEY, '10');
    await clickSave(PIX_KEY);

    const inline = errorIn(PIX_KEY)!;
    expect(inline.getAttribute('role')).toBe('alert');
    expect(inline.hasAttribute('tabindex')).toBe(false);
    expect(inline.tabIndex).toBe(-1);
  });

  it('reports an empty value inline when saving a dirty parameter', async () => {
    changeInput('Customer.MaxAddresses', '   ');
    await clickSave('Customer.MaxAddresses');

    expect(errorIn('Customer.MaxAddresses')?.textContent).toContain('Informe um valor.');
    expect(inputFor('Customer.MaxAddresses').getAttribute('aria-invalid')).toBe('true');
    expect(feedbackText()).not.toContain('Informe um valor.');
    expect(serviceMock.update).not.toHaveBeenCalled();
  });

  it('keeps the not-changed notice global', async () => {
    const parameter = fixture.componentInstance
      .parameters()
      .find((item) => item.key === 'Store.DefaultDeliveryFee')!;

    await fixture.componentInstance.save(parameter);
    fixture.detectChanges();

    expect(feedbackText()).toContain('não foi alterado');
    expect(errorIn('Store.DefaultDeliveryFee')).toBeNull();
  });

  it('shows the load error with a retry action', async () => {
    serviceMock.list.mockReturnValue(
      throwError(() => ({ error: { detail: 'Falha de conexão.' } })),
    );

    fixture.componentInstance.load();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      'Não foi possível carregar os parâmetros.',
    );
    expect(fixture.nativeElement.textContent).toContain('Falha de conexão.');
  });
});
