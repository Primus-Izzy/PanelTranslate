import { payloadRecord, isImageSource } from '@core/message-payload';

describe('payloadRecord', () => {
  it('returns the payload when it is a plain object', () => {
    expect(payloadRecord({ type: 'X', payload: { hostname: 'example.com' } })).toEqual({ hostname: 'example.com' });
  });

  it('returns an empty object for a missing, null, array or primitive payload', () => {
    expect(payloadRecord({ type: 'X' })).toEqual({});
    expect(payloadRecord({ type: 'X', payload: null })).toEqual({});
    expect(payloadRecord({ type: 'X', payload: ['a'] })).toEqual({});
    expect(payloadRecord({ type: 'X', payload: 'text' })).toEqual({});
  });
});

describe('isImageSource', () => {
  it('accepts the two ImageSource shapes', () => {
    expect(isImageSource({ kind: 'url', url: 'https://example.com/a.png' })).toBe(true);
    expect(isImageSource({ kind: 'dataUrl', dataUrl: 'data:image/png;base64,AAAA' })).toBe(true);
  });

  it('rejects anything else', () => {
    expect(isImageSource(undefined)).toBe(false);
    expect(isImageSource('https://example.com/a.png')).toBe(false);
    expect(isImageSource({ kind: 'url' })).toBe(false);
    expect(isImageSource({ kind: 'url', url: 42 })).toBe(false);
    expect(isImageSource({ kind: 'file', url: 'x' })).toBe(false);
  });
});
