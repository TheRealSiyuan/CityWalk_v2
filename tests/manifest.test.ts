import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findExternalLinks } from '../src/portal';
import { ICON_FILES, manifestTags, webManifest } from '../src/manifest';

describe('web app manifest', () => {
  const m = JSON.parse(webManifest());

  it('is a fullscreen, relative-address app', () => {
    expect(m.display).toBe('fullscreen');
    expect(m.start_url).toBe('./');
    expect(m.scope).toBe('./');
  });

  it('lists 192 and 512 icons and a maskable one, all present on disk', () => {
    const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
    for (const f of ICON_FILES) expect(existsSync(`marketing/icons/${f}`)).toBe(true);
    for (const i of m.icons) expect(ICON_FILES).toContain(i.src);
  });

  it('carries no external link (a portal scan would pass)', () => {
    expect(findExternalLinks(webManifest())).toEqual([]);
    expect(findExternalLinks(manifestTags())).toEqual([]);
  });
});
