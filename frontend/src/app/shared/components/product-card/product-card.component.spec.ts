import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ProductCardComponent } from './product-card.component';
import { Product } from '../../models/product.model';

describe('ProductCardComponent', () => {
  let fixture: ComponentFixture<ProductCardComponent>;
  let component: ProductCardComponent;

  const simpleProduct: Product = {
    id: 'p1',
    storeId: 's1',
    categoryId: 'c1',
    categoryName: 'Lanches',
    name: 'Burger artesanal',
    description: 'Pao, carne e queijo',
    price: 22,
    isAvailable: true,
    isFeatured: false,
    displayOrder: 1,
    saleMode: 'single',
    additionals: [],
    choiceOptions: [],
    variations: [],
    optionGroups: [],
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProductCardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(ProductCardComponent);
    component = fixture.componentInstance;
    component.product = simpleProduct;
  });

  it('uses the no-photo placeholder when the product image fails to load', () => {
    const product = { ...simpleProduct, imageUrl: 'https://images.example.test/missing.png' };
    fixture.componentRef.setInput('product', product);
    fixture.detectChanges();

    const card: HTMLElement = fixture.nativeElement;
    const image = card.querySelector('img')!;
    expect(image.getAttribute('src')).toBe(product.imageUrl);
    image.dispatchEvent(new Event('error'));
    fixture.detectChanges();

    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.image-placeholder')).not.toBeNull();
  });

  it('tries the new image when the product photo is replaced', () => {
    fixture.componentRef.setInput('product', { ...simpleProduct, imageUrl: 'https://images.example.test/missing.png' });
    fixture.detectChanges();

    const card: HTMLElement = fixture.nativeElement;
    card.querySelector('img')!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(card.querySelector('img')).toBeNull();

    const replacementUrl = 'https://images.example.test/replacement.png';
    fixture.componentRef.setInput('product', { ...simpleProduct, imageUrl: replacementUrl });
    fixture.detectChanges();

    expect(card.querySelector('img')?.getAttribute('src')).toBe(replacementUrl);
    expect(card.querySelector('.image-placeholder')).toBeNull();
  });

  it('opens the product instead of adding it when the plus affordance is clicked', () => {
    const openSpy = jest.spyOn(component.open, 'emit');
    const addSpy = jest.spyOn(component.add, 'emit');

    fixture.detectChanges();
    const plus = fixture.nativeElement.querySelector('.add-btn') as HTMLButtonElement;
    plus.click();

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(addSpy).not.toHaveBeenCalled();
  });
});
