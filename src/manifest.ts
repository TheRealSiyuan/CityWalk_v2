/**
 * Web app manifest for the public web build, so "Add to Home Screen" on a phone gives an icon
 * and opens the game fullscreen in landscape-friendly mode instead of as a browser tab.
 * Build time only (vite.config.ts). Portal builds get none of it (same rule as link previews).
 * All addresses are relative, so it works at any GitHub Pages path.
 */
export const MANIFEST_FILE = 'manifest.webmanifest';
export const ICON_FILES = ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'] as const;

export function webManifest(): string {
  return JSON.stringify(
    {
      name: 'CityWalk — London',
      short_name: 'CityWalk',
      description: 'Walk, run, jump and swing across a storybook London.',
      start_url: './',
      scope: './',
      display: 'fullscreen',
      display_override: ['fullscreen', 'standalone'],
      background_color: '#f6dcc0',
      theme_color: '#f6dcc0',
      icons: [
        { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    null,
    2,
  );
}

/** Head tags linking the manifest and the iPhone icon. */
export function manifestTags(): string {
  return `<link rel="manifest" href="${MANIFEST_FILE}" />\n    <link rel="apple-touch-icon" href="apple-touch-icon.png" />`;
}
