import { describe, expect, it } from 'vitest';
import { isSameOriginPost } from '@/lib/same-origin';

const request = (extra: Record<string, string>) => new Headers({ host: 'tienda.example', ...extra });

describe('isSameOriginPost', () => {
  it('acepta un Origin del propio sitio', () => {
    expect(isSameOriginPost(request({ origin: 'https://tienda.example' }))).toBe(true);
  });

  it('rechaza un Origin ajeno', () => {
    expect(isSameOriginPost(request({ origin: 'https://evil.example' }))).toBe(false);
  });

  it('rechaza un POST sin Origin ni Referer', () => {
    expect(isSameOriginPost(request({}))).toBe(false);
  });

  it('sin Origin acepta solo un Referer del propio sitio', () => {
    expect(isSameOriginPost(request({ referer: 'https://tienda.example/carrito' }))).toBe(true);
    expect(isSameOriginPost(request({ referer: 'https://evil.example/tienda.example' }))).toBe(false);
  });

  it('un Origin ajeno no se salva con un Referer propio', () => {
    expect(isSameOriginPost(request({ origin: 'https://evil.example', referer: 'https://tienda.example/' }))).toBe(false);
  });

  it('rechaza valores que no son una URL', () => {
    expect(isSameOriginPost(request({ origin: 'null' }))).toBe(false);
  });
});
