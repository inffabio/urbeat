import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CardBrandStripComponent } from './card-brand-strip.component';

describe('CardBrandStripComponent', () => {
  async function create(): Promise<ComponentFixture<CardBrandStripComponent>> {
    await TestBed.configureTestingModule({ imports: [CardBrandStripComponent] }).compileComponents();
    const fixture = TestBed.createComponent(CardBrandStripComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('renders the accepted brands as named images', async () => {
    const fixture = await create();
    const labels = Array.from(
      fixture.nativeElement.querySelectorAll('.brand-chip svg title') as NodeListOf<SVGTitleElement>,
    ).map((title) => title.textContent?.trim());

    expect(labels).toEqual([
      'Visa',
      'Mastercard',
      'American Express',
      'Elo',
      'Hipercard',
      'Diners Club',
    ]);
    expect(fixture.nativeElement.querySelectorAll('.brand-chip svg[role="img"]')).toHaveLength(6);
  });

  it('applies the medium size only when requested', async () => {
    await TestBed.configureTestingModule({ imports: [CardBrandStripComponent] }).compileComponents();

    const small = TestBed.createComponent(CardBrandStripComponent);
    small.componentRef.setInput('size', 'sm');
    small.detectChanges();
    expect((small.nativeElement.querySelector('.brand-strip') as HTMLElement).classList).not.toContain('is-md');

    const medium = TestBed.createComponent(CardBrandStripComponent);
    medium.componentRef.setInput('size', 'md');
    medium.detectChanges();
    expect((medium.nativeElement.querySelector('.brand-strip') as HTMLElement).classList).toContain('is-md');
  });
});
