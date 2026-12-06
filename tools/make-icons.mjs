import { chromium } from 'playwright';
const svg = (pad) => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' width='100%' height='100%'><rect width='32' height='32' fill='#f6dcc0'/><g transform='translate(16 16) scale(${pad}) translate(-16 -16)'><path d='M14 27V11l2-6 2 6v16z' fill='#c9a561'/><circle cx='16' cy='14' r='2.2' fill='#fff'/></g></svg>`;
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
for (const [name, size, pad] of [['icon-192.png',192,0.8],['icon-512.png',512,0.8],['apple-touch-icon.png',180,0.8],['icon-maskable-512.png',512,0.6]]) {
  const p = await b.newPage({ viewport: { width: size, height: size } });
  await p.setContent(`<body style="margin:0">${svg(pad)}</body>`);
  await p.screenshot({ path: `marketing/icons/${name}` });
}
await b.close();
