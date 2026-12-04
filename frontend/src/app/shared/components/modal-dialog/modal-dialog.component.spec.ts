import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalDialogComponent } from './modal-dialog.component';

@Component({
  standalone: true,
  imports: [ModalDialogComponent],
  template: `
    <button id="opener" type="button">Abrir</button>
    @if (open) {
      <app-modal-dialog
        [labelledBy]="'dialog-title'"
        [busy]="busy"
        [dismissible]="dismissible"
        (dismiss)="onDismiss()"
      >
        <h2 id="dialog-title">Pagar mensalidade</h2>
        <input id="field" />
        <button id="primary" type="button">Confirmar</button>
      </app-modal-dialog>
    }
  `,
})
class HostComponent {
  open = true;
  busy = false;
  dismissible = true;
  dismissed = 0;

  onDismiss(): void {
    this.dismissed += 1;
    this.open = false;
  }
}

describe('ModalDialogComponent', () => {
  async function create(): Promise<ComponentFixture<HostComponent>> {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  function dialog(fixture: ComponentFixture<HostComponent>): HTMLElement {
    return fixture.nativeElement.querySelector('.urbeat-modal') as HTMLElement;
  }

  it('renders a labelled modal dialog with a close affordance', async () => {
    const fixture = await create();
    const element = dialog(fixture);

    expect(element.getAttribute('role')).toBe('dialog');
    expect(element.getAttribute('aria-modal')).toBe('true');
    expect(element.getAttribute('aria-labelledby')).toBe('dialog-title');
    const close = element.querySelector('.urbeat-modal-close') as HTMLButtonElement;
    expect(close.getAttribute('aria-label')).toBe('Fechar');
    expect(close.disabled).toBe(false);
  });

  it('moves focus into the dialog when it mounts', async () => {
    const fixture = await create();

    expect(document.activeElement).toBe(dialog(fixture));
  });

  it('closes on Escape, but not while busy', async () => {
    const fixture = await create();
    fixture.componentInstance.busy = true;
    fixture.detectChanges();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(fixture.componentInstance.dismissed).toBe(0);
    expect((fixture.nativeElement.querySelector('.urbeat-modal-close') as HTMLButtonElement).disabled).toBe(true);

    fixture.componentInstance.busy = false;
    fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(fixture.componentInstance.dismissed).toBe(1);
  });

  it('dismisses on the backdrop only, never when the content is clicked', async () => {
    const fixture = await create();
    const content = fixture.nativeElement.querySelector('#dialog-title') as HTMLElement;

    content.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.dismissed).toBe(0);

    (fixture.nativeElement.querySelector('.urbeat-modal-backdrop') as HTMLElement).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.dismissed).toBe(1);
  });

  it('wraps Tab and Shift+Tab inside the dialog', async () => {
    const fixture = await create();
    const element = dialog(fixture);
    const close = element.querySelector('.urbeat-modal-close') as HTMLButtonElement;
    const primary = element.querySelector('#primary') as HTMLButtonElement;

    primary.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(close);

    close.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(primary);
  });

  it('locks the page scroll while open and restores focus and overflow when it closes', async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.open = false;
    fixture.detectChanges();

    const opener = fixture.nativeElement.querySelector('#opener') as HTMLButtonElement;
    opener.focus();
    expect(document.body.style.overflow).not.toBe('hidden');

    fixture.componentInstance.open = true;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(document.body.style.overflow).toBe('hidden');

    fixture.componentInstance.open = false;
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(opener);
  });
});
