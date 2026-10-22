import { describe, expect, it } from 'vitest';
import { horizontalWheelDelta, horizontalWindow } from './horizontalWindow';

describe('horizontal card window', () => {
  it('bounds DOM work independently of playlist length, including a jump to the end', () => {
    for (const total of [1, 8, 401, 5000]) {
      for (const offset of [0, 1750, Math.max(0, total - 4) * 436]) {
        const range = horizontalWindow(total, offset, 436, 4);
        expect(range.end - range.start).toBeLessThanOrEqual(12);
        expect(range.end).toBeLessThanOrEqual(total);
        expect(range.start).toBeGreaterThanOrEqual(0);
      }
    }
    expect(horizontalWindow(5000, 4996 * 436, 436, 4)).toEqual({ start: 4992, end: 5000 });
  });
});

describe('wheel ownership', () => {
  const wheel = { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false };
  it('converts vertical wheel movement only when there is room to scroll', () => {
    expect(horizontalWheelDelta(wheel, 0, 1000, 800)).toBe(100);
    expect(horizontalWheelDelta(wheel, 980, 1000, 800)).toBe(20);
    expect(horizontalWheelDelta(wheel, 1000, 1000, 800)).toBeNull();
    expect(horizontalWheelDelta({ ...wheel, deltaY: -100 }, 0, 1000, 800)).toBeNull();
    expect(horizontalWheelDelta(wheel, 0, 0, 800)).toBeNull();
  });
  it.each([{ deltaX: 120 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }])(
    'preserves native gestures and zoom: %o', overrides => {
      expect(horizontalWheelDelta({ ...wheel, ...overrides }, 200, 1000, 800)).toBeNull();
    },
  );
  it('normalizes line and page wheel units', () => {
    expect(horizontalWheelDelta({ ...wheel, deltaY: 2, deltaMode: 1 }, 0, 3000, 800)).toBe(32);
    expect(horizontalWheelDelta({ ...wheel, deltaY: 1, deltaMode: 2 }, 0, 3000, 800)).toBe(800);
  });
});
