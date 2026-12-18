/**
 * Shown on the loading screen when the browser cannot give the game a WebGL context (hardware
 * acceleration switched off, a very old phone, a blocked or crashed graphics driver). Without it
 * the player sees the "CityWalk" splash forever and assumes the game is broken.
 */
export const NO_WEBGL_TITLE = 'CityWalk needs WebGL';
export const NO_WEBGL_HELP =
  'Your browser could not start 3D graphics. Turn on hardware acceleration in its settings, update the browser, or try another one (Chrome, Edge, Firefox, Safari).';

export function showNoWebGL(loading: HTMLElement | null): void {
  if (!loading) return;
  const doc = loading.ownerDocument;
  const title = doc.createElement('div');
  title.textContent = NO_WEBGL_TITLE;
  const help = doc.createElement('p');
  help.id = 'loading-error';
  help.textContent = NO_WEBGL_HELP;
  loading.replaceChildren(title, help);
  loading.classList.add('failed');
}
