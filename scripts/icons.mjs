// Regenerates every app icon from branding/logo.svg into overlay/resources/ (copied over
// VS Code's own icons by prepare.sh). Needs Chromium for Playwright, macOS's sips and
// iconutil, and VS Code's node_modules:
//   node scripts/icons.mjs [path/to/vscode]
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const here = path.dirname(new URL(import.meta.url).pathname);
const repo = path.dirname(here);
const vs = path.resolve(process.argv[2] || path.join(repo, '..', 'vscode'));
const { chromium } = await import(path.join(vs, 'node_modules', 'playwright-core', 'index.mjs'));
const svg = fs.readFileSync(path.join(repo, 'branding', 'logo.svg'), 'utf8');
const out = path.join(repo, 'overlay', 'resources');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quill-icons-'));

function findChromium() {
	const cache = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
	for (const dir of fs.existsSync(cache) ? fs.readdirSync(cache).sort().reverse() : []) {
		for (const exe of ['chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell']) {
			const p = path.join(cache, dir, exe);
			if (fs.existsSync(p)) { return p; }
		}
	}
	return undefined;
}

const browser = await chromium.launch({ executablePath: findChromium() });
const page = await browser.newPage();

// mac: the icon on Apple's grid (art 824 of 1024, with shadow). square: the tile cropped
// to its edges, for Windows and Linux, which draw no shape of their own.
const art = { mac: svg, square: svg.replace('viewBox="0 0 1024 1024"', 'viewBox="92 92 840 840"') };

async function render(html, width, height, file, transparent = true) {
	await page.setViewportSize({ width, height });
	await page.setContent(`<html><body style="margin:0;overflow:hidden;background:${transparent ? 'transparent' : '#fff'}">${html}</body></html>`);
	await page.screenshot({ path: file, omitBackground: transparent });
}
const icon = (kind, size) => art[kind].replace('<svg ', `<svg width="${size}" height="${size}" `);
async function png(kind, size, file) { await render(icon(kind, size), size, size, file); return file; }

// sips writes top-down bitmaps (negative height); store them bottom-up, the classic
// layout every Windows loader reads
function bottomUp(bmp) {
	const height = bmp.readInt32LE(22);
	if (height >= 0) { return bmp; }
	const width = bmp.readInt32LE(18), bits = bmp.readUInt16LE(28), start = bmp.readUInt32LE(10);
	const row = Math.ceil(width * bits / 32) * 4, rows = -height;
	const out = Buffer.from(bmp);
	for (let y = 0; y < rows; y++) {
		bmp.copy(out, start + (rows - 1 - y) * row, start + y * row, start + (y + 1) * row);
	}
	out.writeInt32LE(rows, 22);
	return out;
}

function write(rel, data) {
	const p = path.join(out, rel);
	fs.mkdirSync(path.dirname(p), { recursive: true });
	fs.writeFileSync(p, data);
	console.log('wrote', path.relative(repo, p));
}

// macOS .icns
const iconset = path.join(tmp, 'code.iconset');
fs.mkdirSync(iconset);
for (const s of [16, 32, 128, 256, 512]) {
	await png('mac', s, path.join(iconset, `icon_${s}x${s}.png`));
	await png('mac', s * 2, path.join(iconset, `icon_${s}x${s}@2x.png`));
}
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(tmp, 'code.icns')]);
write('darwin/code.icns', fs.readFileSync(path.join(tmp, 'code.icns')));

// Windows .ico: PNG entries (Windows Vista and later)
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = [];
for (const s of sizes) { pngs.push(fs.readFileSync(await png('square', s, path.join(tmp, `ico${s}.png`)))); }
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
	const e = 6 + 16 * i;
	header.writeUInt8(s >= 256 ? 0 : s, e); header.writeUInt8(s >= 256 ? 0 : s, e + 1);
	header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
	header.writeUInt32LE(pngs[i].length, e + 8); header.writeUInt32LE(offset, e + 12);
	offset += pngs[i].length;
});
write('win32/code.ico', Buffer.concat([header, ...pngs]));
write('win32/code_70x70.png', fs.readFileSync(await png('square', 70, path.join(tmp, 't70.png'))));
write('win32/code_150x150.png', fs.readFileSync(await png('square', 150, path.join(tmp, 't150.png'))));

// Linux
write('linux/code.png', fs.readFileSync(await png('square', 1024, path.join(tmp, 'linux.png'))));

// Installer wizard images (24-bit BMP, no transparency): the tall side panel and the small corner logo
const big = [[100, 164, 314], [125, 192, 386], [150, 246, 459], [175, 273, 556], [200, 328, 604], [225, 355, 700], [250, 410, 797]];
for (const [scale, w, h] of big) {
	const s = Math.round(w * 0.62);
	const html = `<div style="width:${w}px;height:${h}px;background:linear-gradient(160deg,#9152EE,#5B5CF0 55%,#2D6CF2);display:flex;align-items:center;justify-content:center">${icon('mac', s)}</div>`;
	const f = path.join(tmp, `big${scale}.png`);
	await render(html, w, h, f, false);
	execFileSync('sips', ['-s', 'format', 'bmp', f, '--out', path.join(tmp, `big${scale}.bmp`)], { stdio: 'ignore' });
	write(`win32/inno-big-${scale}.bmp`, bottomUp(fs.readFileSync(path.join(tmp, `big${scale}.bmp`))));
}
const small = [[100, 55, 55], [125, 64, 68], [150, 83, 80], [175, 92, 97], [200, 110, 106], [225, 119, 123], [250, 138, 140]];
for (const [scale, w, h] of small) {
	const s = Math.min(w, h);
	const html = `<div style="width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center">${icon('mac', s)}</div>`;
	const f = path.join(tmp, `small${scale}.png`);
	await render(html, w, h, f, false);
	execFileSync('sips', ['-s', 'format', 'bmp', f, '--out', path.join(tmp, `small${scale}.bmp`)], { stdio: 'ignore' });
	write(`win32/inno-small-${scale}.bmp`, bottomUp(fs.readFileSync(path.join(tmp, `small${scale}.bmp`))));
}

// the window icon inside the IDE: the tile alone, no shadow
const tile = svg.replace('viewBox="0 0 1024 1024"', 'viewBox="100 100 824 824"')
	.replace(/<g filter="url\(#shadow\)">\s*(<rect[^>]*\/>)\s*<\/g>/, '$1')
	.replace(/\n\s*<!--.*?-->/g, '').replace(/\n\s+/g, ' ').replace(/> </g, '><').trim() + '\n';
const appSvg = path.join(repo, 'overlay', 'src', 'vs', 'workbench', 'contrib', 'quill', 'browser', 'media', 'icons', 'app.svg');
fs.writeFileSync(appSvg, tile);
console.log('wrote', path.relative(repo, appSvg));

await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
