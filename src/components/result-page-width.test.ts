// ultimate-61: at 390 px no tab of the result page may be wider than the window. The page is bundled as it is, a
// Chromium lays it out, and the audit request is answered with a made-up result (nothing leaves the machine).
// Skipped where no Chromium is installed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { build } from 'vite';
import { seoPage } from '@/lib/ai-visibility/__fixtures__/pages';
import type { AuditResult, Finding, Module, StreamEvent } from '@/types';

const CHROMIUM = [process.env.AI_LOCAL_CHROMIUM, process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/chromium', '/usr/bin/google-chrome', chromium.executablePath()]
  .find(p => p && existsSync(p));
const SRC = path.resolve(__dirname, '..');

// no place to break the line before its end
const LONG = `https://example.com/${'x'.repeat(120)}`;
const LABELS: [Module, string, string][] = [
  ['seo', 'SEO', 'SEO'], ['content', 'Inhalte', 'Content'], ['legal', 'Rechtliches', 'Legal'], ['ux', 'UX & Struktur', 'UX & Structure'],
  ['tech', 'Technik', 'Tech'], ['performance', 'Performance', 'Performance'], ['accessibility', 'Barrierefreiheit', 'Accessibility'],
  ['ai', 'KI-Sichtbarkeit', 'AI visibility'], ['offers', 'Angebote', 'Offers'],
];
const finding = (n: number): Finding => ({
  id: `f${n}`, priority: 'important', module: 'seo', effort: 'low', impact: 'low', affectedUrl: LONG,
  title_de: `Befund ${n}: ${LONG}`, title_en: `Finding ${n}: ${LONG}`, description_de: LONG, description_en: LONG, recommendation_de: LONG, recommendation_en: LONG,
});
const numbers = { clicks: 1200, impressions: 98000, ctr: 0.0123, position: 12.3 };

function result(modules: number, search: 'ok' | 'api-error'): AuditResult {
  return {
    config: { url: 'https://example.com/', modules: ['seo'] }, auditedAt: '2026-12-01T10:00:00.000Z', domain: 'example.com', totalScore: 96,
    moduleScores: LABELS.slice(0, modules).map(([module, label_de, label_en]) => ({ module, score: 98, label_de, label_en })),
    findings: Array.from({ length: 22 }, (_, i) => finding(i)), topFindings: [], strengths_de: [LONG], strengths_en: [LONG],
    crawlStats: { crawledPages: 34, brokenLinks: [], httpErrors: [], unreachable: [], renderFailed: [], redirectChains: [], externalLinks: 3 },
    pages: Array.from({ length: 34 }, (_, i) => seoPage({ url: `https://example.com/seite-${i}` })),
    gscResult: search === 'ok'
      ? { state: 'ok', data: { resolved: { siteUrl: LONG, variant: 'https' }, startDate: '2026-11-01', endDate: '2026-11-28', totals: numbers, topQueries: [{ keys: ['webdesign'], ...numbers }], topPages: [{ keys: [LONG], ...numbers }] } }
      : { state: 'api-error', message: LONG },
    bingResult: search === 'ok'
      ? { state: 'ok', data: { siteUrl: LONG, totals: numbers, topQueries: [{ query: 'webdesign', ...numbers }], topPages: [{ page: LONG, ...numbers }] } }
      : { state: 'api-error', message: LONG },
    claudePrompt: 'WEBSITE_AUDIT_REQUEST', summary_de: `**${LONG}** erreicht 96/100.`, summary_en: `**${LONG}** reaches 96/100.`,
  } as unknown as AuditResult;
}

const TABS = ['Findings (22)', 'Seiten (34)', 'SSL & DNS', 'Search Console', 'Bing', 'Claude-Prompt'];

describe.skipIf(!CHROMIUM)('result page at 390 px (ultimate-61)', () => {
  let browser: Browser;
  let script = '';

  beforeAll(async () => {
    const entry = 'virtual:result-page';
    const out = await build({
      configFile: false, logLevel: 'silent', root: SRC, resolve: { alias: { '@': SRC } }, esbuild: { jsx: 'automatic', jsxDev: false },
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'entry', resolveId: id => (id === entry ? `\0${entry}` : null),
        load: id => (id === `\0${entry}` ? `import { createElement } from 'react'; import { createRoot } from 'react-dom/client'; import App from '@/components/AuditApp';
          createRoot(document.getElementById('root')).render(createElement(App));` : null),
      }],
      build: { write: false, minify: false, rollupOptions: { input: entry, output: { format: 'iife', inlineDynamicImports: true } } },
    });
    const chunks = (Array.isArray(out) ? out : [out]).flatMap(o => ('output' in o ? o.output : []));
    script = chunks.map(c => (c.type === 'chunk' ? c.code : '')).join('\n');
    browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] });
  }, 60_000);

  afterAll(async () => { await browser?.close(); });

  async function open(payload: AuditResult): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    page.setDefaultTimeout(10_000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(String(e)));
    const css = readFileSync(path.join(SRC, 'app/globals.css'), 'utf8');
    const events: StreamEvent[] = [{ type: 'result', payload }];
    await page.route('**/*', r => {
      const { pathname } = new URL(r.request().url());
      if (pathname === '/') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` });
      if (pathname === '/app.js') return r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script });
      if (pathname === '/api/config') return r.fulfill({ json: {} });
      if (pathname === '/api/audit') return r.fulfill({ contentType: 'text/event-stream', body: events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') });
      return r.abort();
    });
    await page.goto('http://result-page.test/');
    expect(errors).toEqual([]);
    await page.fill('#audit-target-url', 'https://example.com/');
    await page.press('#audit-target-url', 'Enter');
    return page;
  }
  const width = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

  it.each([[9, 'ok'], [8, 'api-error'], [7, 'ok']] as const)('%i modules, search data %s: no tab is wider than the window', async (modules, search) => {
    const page = await open(result(modules, search));
    try {
      const widths: Record<string, number> = {};
      for (const name of TABS) {
        await page.getByRole('button', { name }).first().click();
        widths[name] = await width(page);
      }
      // two columns of equal width below the total score, every module in one of them
      const tiles = await page.locator('.score-modules-row > div').evaluateAll(els => els.map(el => el.getBoundingClientRect().left));
      expect(tiles).toEqual(Array.from({ length: modules }, (_, i) => (i % 2 ? 199 : 24)));
      await page.getByRole('button', { name: TABS[0] }).click();
      const previous = { ...result(modules, search), totalScore: 90, findings: [finding(0), finding(99)] };
      await page.setInputFiles('input[type=file]', { name: 'before.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(previous)) });
      await page.getByRole('heading', { name: 'Audit-Vergleich' }).waitFor();
      widths.comparison = await width(page);
      expect(widths).toEqual(Object.fromEntries([...TABS, 'comparison'].map(name => [name, 390])));
    } finally {
      await page.close();
    }
  }, 60_000);
});
