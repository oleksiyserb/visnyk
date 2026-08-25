import { describe, expect, it } from 'vitest';
import { ProductSlug } from '@visnyk/schemas';
import { buildSlug } from './products.service.js';

const ok = (slug: string) => ProductSlug.safeParse(slug).success;

/**
 * A slug is not free-form: `Manifest.carries` and a pinned Firmware are both `ProductSlug`,
 * so a slug the schema will not take makes every document that names it unbuildable. The
 * development scripts rolled their own and produced 14-character ones, which is how a
 * demo Product ended up with a manifest that could not be signed.
 */
describe('the slug a Product is given', () => {
  it('is one the schema will take, for any name', () => {
    for (const name of [
      'Atlas Desktop',
      'Sensor board firmware',
      // The one that broke: short enough to keep its name and still reach the minimum.
      'esp32',
      'stm32',
      'Qt',
      'Вісник',
      'a',
      '   ',
      '!!!',
      'x'.repeat(200),
      'Ünïcödé Ñâmé',
    ]) {
      expect(ok(buildSlug(name)), `${name} -> ${buildSlug(name)}`).toBe(true);
    }
  });

  it('is long enough even when the name contributes nothing', () => {
    expect(buildSlug('!').length).toBeGreaterThanOrEqual(16);
  });

  it('is different every time, so Products cannot be enumerated by guessing', () => {
    const many = new Set(Array.from({ length: 200 }, () => buildSlug('Atlas Desktop')));
    expect(many.size).toBe(200);
  });

  it('keeps a readable half, which is the whole reason it is not just random', () => {
    expect(buildSlug('Sensor board firmware').startsWith('sensor-board-firmware-')).toBe(true);
  });
});
