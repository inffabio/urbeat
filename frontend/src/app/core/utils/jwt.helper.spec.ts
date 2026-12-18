import { getTokenExpiry, getTokenSubject, isTokenExpired, resolveTokenRole } from './jwt.helper';

const ROLE_CLAIM = 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role';

function encodeToken(payload: unknown): string {
  return `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload))}.signature`;
}

describe('resolveTokenRole', () => {
  it('resolves a customer token', () => {
    expect(resolveTokenRole(encodeToken({ role: 'Customer' }))).toBe('Customer');
  });

  it('resolves a seller token', () => {
    expect(resolveTokenRole(encodeToken({ role: 'Seller' }))).toBe('Seller');
  });

  it('resolves an admin token', () => {
    expect(resolveTokenRole(encodeToken({ role: 'Admin' }))).toBe('Admin');
  });

  it('reads the canonical Microsoft role claim', () => {
    expect(resolveTokenRole(encodeToken({ [ROLE_CLAIM]: 'Seller' }))).toBe('Seller');
  });

  it('gives the administrative role precedence over any other role in the token', () => {
    expect(resolveTokenRole(encodeToken({ role: ['Customer', 'Admin'] }))).toBe('Admin');
    expect(resolveTokenRole(encodeToken({ role: ['Seller', 'Admin'] }))).toBe('Admin');
  });

  it('gives the seller role precedence over customer in a multi-role token', () => {
    expect(resolveTokenRole(encodeToken({ role: ['Customer', 'Seller'] }))).toBe('Seller');
  });

  it('returns null for unknown roles, invalid tokens and empty values', () => {
    expect(resolveTokenRole(encodeToken({ role: 'Driver' }))).toBeNull();
    expect(resolveTokenRole('not-a-jwt')).toBeNull();
    expect(resolveTokenRole('')).toBeNull();
  });
});

describe('token expiry helpers', () => {
  const nowMs = 1_700_000_000_000;
  const nowSeconds = Math.floor(nowMs / 1000);

  it('returns the expiry in milliseconds when the token carries a numeric exp', () => {
    expect(getTokenExpiry(encodeToken({ role: 'Seller', exp: nowSeconds + 900 }))).toBe((nowSeconds + 900) * 1000);
  });

  it('returns null when the token has no numeric exp or is invalid', () => {
    expect(getTokenExpiry(encodeToken({ role: 'Seller' }))).toBeNull();
    expect(getTokenExpiry(encodeToken({ role: 'Seller', exp: 'soon' }))).toBeNull();
    expect(getTokenExpiry('not-a-jwt')).toBeNull();
  });

  it('marks a token expired once its exp is at or before now plus skew', () => {
    const expired = encodeToken({ exp: nowSeconds - 1 });
    const atLimit = encodeToken({ exp: nowSeconds });
    const insideSkew = encodeToken({ exp: nowSeconds + 10 });
    const valid = encodeToken({ exp: nowSeconds + 60 });

    expect(isTokenExpired(expired, 0, nowMs)).toBe(true);
    expect(isTokenExpired(atLimit, 0, nowMs)).toBe(true);
    expect(isTokenExpired(insideSkew, 30_000, nowMs)).toBe(true);
    expect(isTokenExpired(valid, 30_000, nowMs)).toBe(false);
    expect(isTokenExpired(valid, 0, nowMs)).toBe(false);
  });

  it('never treats a token without a numeric exp as expired', () => {
    expect(isTokenExpired(encodeToken({ role: 'Seller' }), 30_000, nowMs)).toBe(false);
    expect(isTokenExpired('literal-token', 30_000, nowMs)).toBe(false);
  });

  it('reads the subject claim when present', () => {
    expect(getTokenSubject(encodeToken({ sub: 'user-123', role: 'Seller' }))).toBe('user-123');
    expect(getTokenSubject(encodeToken({ role: 'Seller' }))).toBeNull();
    expect(getTokenSubject(encodeToken({ sub: 42 }))).toBeNull();
    expect(getTokenSubject('not-a-jwt')).toBeNull();
  });
});
