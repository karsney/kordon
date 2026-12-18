import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const distDir = path.join(rootDir, 'dist');

const MAX_LINES = 550;
const FORBIDDEN_DASHES = /[\u2014\u2013]/;
const FORBIDDEN_BRANDS = /\b(discord|teamspeak)\b/i;

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx|astro|css|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(message);
  }
}

async function checkI18nParity() {
  const enSrc = fs.readFileSync(path.join(srcDir, 'i18n', 'en.ts'), 'utf8');
  const trSrc = fs.readFileSync(path.join(srcDir, 'i18n', 'tr.ts'), 'utf8');

  const extractKeys = (content) => {
    const keys = [];
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^\s{2,}([a-zA-Z0-9_]+):/);
      if (m) keys.push(m[1]);
    }
    return keys;
  };

  const enKeys = extractKeys(enSrc);
  const trKeys = extractKeys(trSrc);
  assert(enKeys.length > 20, 'Expected substantial keys in en.ts');
  assert(
    JSON.stringify(enKeys) === JSON.stringify(trKeys),
    `i18n key structure mismatch between en.ts (${enKeys.length}) and tr.ts (${trKeys.length})`
  );
  console.log(`PASS: i18n parity (${enKeys.length} keys matched between EN and TR)`);
}

function checkSourceHygiene() {
  const files = walkFiles(srcDir);
  assert(files.length > 0, 'No source files found in website/src');

  for (const file of files) {
    const rel = path.relative(rootDir, file);
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);

    assert(
      lines.length <= MAX_LINES,
      `File ${rel} has ${lines.length} lines (limit is ${MAX_LINES})`
    );
    assert(
      !FORBIDDEN_DASHES.test(content),
      `Forbidden em-dash or en-dash found in ${rel}`
    );
    assert(
      !FORBIDDEN_BRANDS.test(content),
      `Forbidden competitor brand reference found in ${rel}`
    );
    if (file.endsWith('.astro')) {
      assert(!/\bclassName=/.test(content), `Use class= instead of className= in ${rel}`);
    }
  }
  console.log(`PASS: source hygiene (${files.length} files <= ${MAX_LINES} lines, zero forbidden punctuation/brands)`);
}

function checkBuiltOutput() {
  assert(fs.existsSync(distDir), 'dist/ folder missing. Run npm run build first.');

  const requiredFiles = [
    'index.html',
    path.join('tr', 'index.html'),
    'sitemap-index.xml',
    'robots.txt',
    'llms.txt',
    '_headers',
    'favicon.svg',
    path.join('media', 'kordon-kapak.png'),
    path.join('media', 'kordon-kapak-en.png'),
    path.join('media', 'ekran-paylasimi.png'),
    path.join('media', 'screen-share-en.png'),
    path.join('media', 'sohbet.png'),
    path.join('media', 'chat-en.png'),
    path.join('media', 'sesli-sohbet.png'),
    path.join('media', 'voice-en.png'),
  ];

  for (const rel of requiredFiles) {
    const full = path.join(distDir, rel);
    assert(fs.existsSync(full), `Missing build output: ${rel}`);
  }

  for (const htmlRel of ['index.html', path.join('tr', 'index.html')]) {
    const html = fs.readFileSync(path.join(distDir, htmlRel), 'utf8');
    assert(html.includes('<link rel="canonical"'), `${htmlRel}: missing canonical tag`);
    assert(html.includes('hreflang="en"'), `${htmlRel}: missing hreflang="en"`);
    assert(html.includes('hreflang="tr"'), `${htmlRel}: missing hreflang="tr"`);
    assert(html.includes('hreflang="x-default"'), `${htmlRel}: missing hreflang="x-default"`);
    assert(html.includes('property="og:image"'), `${htmlRel}: missing og:image`);
    assert(html.includes('application/ld+json'), `${htmlRel}: missing JSON-LD structured data`);
    assert(html.includes('Kordon'), `${htmlRel}: missing pre-rendered brand content`);
  }

  const trHtml = fs.readFileSync(path.join(distDir, 'tr', 'index.html'), 'utf8');
  assert(
    trHtml.includes('<title>Kordon | Windows için sesli sohbet ve ekran paylaşımı</title>'),
    'tr/index.html missing localized Turkish <title>'
  );
  assert(
    trHtml.includes('Arkadaşlarınla konuş, ekranını paylaş.'),
    'tr/index.html missing pre-rendered Turkish heading'
  );

  const enHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert(
    enHtml.includes('<title>Kordon | Voice chat and screen sharing for Windows</title>'),
    'index.html missing localized English <title>'
  );
  assert(
    enHtml.includes('Talk with friends, share your screen.'),
    'index.html missing pre-rendered English heading'
  );

  console.log('PASS: static SEO build artifacts, hreflang, canonical, JSON-LD, and pre-rendered EN/TR pages verified');
}

await checkI18nParity();
checkSourceHygiene();
checkBuiltOutput();
console.log('ALL WEBSITE CHECKS PASSED');
