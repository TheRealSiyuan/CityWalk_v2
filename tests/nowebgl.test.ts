import { describe, expect, it } from 'vitest';
import { NO_WEBGL_HELP, NO_WEBGL_TITLE, showNoWebGL } from '../src/nowebgl';

interface FakeEl { id?: string; textContent?: string; children?: FakeEl[]; classes: Set<string>; ownerDocument: { createElement(t: string): FakeEl }; replaceChildren(...c: FakeEl[]): void; classList: { add(c: string): void } }
function fakeEl(): FakeEl {
  const doc = { createElement: () => fakeEl() };
  const el: FakeEl = {
    classes: new Set(),
    ownerDocument: doc,
    replaceChildren(...c) { el.children = c; },
    classList: { add: (c) => el.classes.add(c) },
  };
  return el;
}

describe('no-WebGL message', () => {
  it('replaces the splash with a title and a how-to-fix line, and marks it failed', () => {
    const loading = fakeEl();
    showNoWebGL(loading as unknown as HTMLElement);
    expect(loading.children?.map((c) => c.textContent)).toEqual([NO_WEBGL_TITLE, NO_WEBGL_HELP]);
    expect(loading.children?.[1].id).toBe('loading-error');
    expect(loading.classes.has('failed')).toBe(true);
  });

  it('does nothing when there is no loading element', () => {
    expect(() => showNoWebGL(null)).not.toThrow();
  });
});
