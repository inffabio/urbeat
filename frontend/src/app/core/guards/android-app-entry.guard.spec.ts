import { TestBed } from '@angular/core/testing';
import { provideRouter, UrlTree } from '@angular/router';
import { androidAppEntryGuard } from './android-app-entry.guard';

const isNativePlatform = jest.fn<boolean, []>();
const getPlatform = jest.fn<string, []>();

jest.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => isNativePlatform(),
    getPlatform: () => getPlatform(),
  },
}));

describe('androidAppEntryGuard', () => {
  const run = () => TestBed.runInInjectionContext(() => androidAppEntryGuard({} as any, {} as any));

  beforeEach(() => {
    isNativePlatform.mockReset();
    getPlatform.mockReset();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  afterEach(() => TestBed.resetTestingModule());

  it('opens the Android app on the tickets this phone printed', () => {
    isNativePlatform.mockReturnValue(true);
    getPlatform.mockReturnValue('android');

    const result = run();

    expect(result).toBeInstanceOf(UrlTree);
    expect((result as UrlTree).toString()).toBe('/app/impressao/celular');
  });

  it('leaves the marketing landing page to the browser', () => {
    isNativePlatform.mockReturnValue(false);
    getPlatform.mockReturnValue('web');

    expect(run()).toBe(true);
  });

  it('does not take over the iOS app, which cannot host the agent', () => {
    isNativePlatform.mockReturnValue(true);
    getPlatform.mockReturnValue('ios');

    expect(run()).toBe(true);
  });
});
