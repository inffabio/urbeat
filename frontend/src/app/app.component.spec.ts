import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AppComponent } from './app.component';
import { AppUpdateService } from './core/services/app-update.service';
import { ServerAccessService } from './core/services/server-access.service';

describe('AppComponent', () => {
  let serverAccess: ServerAccessService;
  const notice = signal<'version' | 'recovery' | 'check-error' | null>(null);
  const applyNotice = jest.fn();

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [{ provide: AppUpdateService, useValue: { init: jest.fn(), notice, busy: signal(false), actionError: signal(false), applyNotice } }],
    }).compileComponents();

    serverAccess = TestBed.inject(ServerAccessService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('offers an explicit reload with a warning instead of discarding edits', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const input = document.createElement('input');
    input.value = 'edição em andamento';
    fixture.nativeElement.querySelector('ion-router-outlet').appendChild(input);
    notice.set('version');
    fixture.detectChanges();
    expect(input.value).toBe('edição em andamento');
    const status = fixture.nativeElement.querySelector('[role="status"]') as HTMLElement;
    expect(status.textContent).toContain('não salvas');
    const button = status.querySelector('button') as HTMLButtonElement;
    expect(applyNotice).not.toHaveBeenCalled();
    button.click();
    expect(applyNotice).toHaveBeenCalledTimes(1);
    notice.set(null);
  });

  it('does not render the overlay while the server is idle', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-server-access-overlay')).toBeNull();
  });

  it('renders the global overlay at the app root while requests are in flight', () => {
    const fixture = TestBed.createComponent(AppComponent);

    serverAccess.begin();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-server-access-overlay')).not.toBeNull();

    serverAccess.end();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-server-access-overlay')).toBeNull();
  });

  it('marks the routed content inert while the overlay blocks interaction', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();

    const outlet = fixture.nativeElement.querySelector('ion-router-outlet') as HTMLElement;
    expect(outlet.getAttribute('inert')).toBeNull();

    serverAccess.begin();
    fixture.detectChanges();

    expect(outlet.getAttribute('inert')).not.toBeNull();
  });
});
