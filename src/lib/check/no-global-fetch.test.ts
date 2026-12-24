// websites-27 (Codex review of c5c021d): a page whose HTML makes the parser
// throw must not lead to any request outside the safe-fetch transport: the
// crawler's error classifier used to HEAD-probe the URL with the global fetch,
// following redirects anywhere.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { crawlSite } from '@/lib/crawler';
import { parse } from 'node-html-parser';
import { classifyWithoutNetwork, runCheck } from './run-check';
import { FakeNet, type FakeAnswer } from './fake-net';
import type { RenderResult, Renderer } from '@/lib/renderer/types';

vi.mock('node-html-parser', async orig => {
  const real = await orig<typeof import('node-html-parser')>();
  return { ...real, parse: vi.fn(real.parse) };
});
// 10,000 nested elements made node-html-parser 7 throw in the crawler's link parsing; version 9 parses them.
// So the parser is made to throw here, and the tests do not depend on a depth limit.
const parserThrows = () => vi.mocked(parse).mockImplementation(() => { throw new RangeError('Maximum call stack size exceeded'); });

const DEEP = `<!doctype html><html><head><title>Tief verschachtelt</title></head><body>${'<div>'.repeat(10_000)}x${'</div>'.repeat(10_000)}</body></html>`;

const deepRenderer: Renderer = {
  mode: 'static',
  async fetch(url: string): Promise<RenderResult> {
    return { url, finalUrl: url, status: 200, contentType: 'text/html', headers: {}, html: DEEP, redirectChain: [], loopDetected: false, loadTimeMs: 1, protocol: null, mode: 'static' };
  },
  async close() {},
};

const realParse = vi.mocked(parse).getMockImplementation()!;
afterEach(() => { vi.unstubAllGlobals(); vi.mocked(parse).mockImplementation(realParse); });

describe('HTML the parser cannot handle', () => {
  it('when the parser throws, the default classifier would call the global fetch', async () => {
    parserThrows();
    const spy = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }));
    vi.stubGlobal('fetch', spy);
    await crawlSite('https://attacker.example/', 1, undefined, 'ua', [], [], undefined, undefined, deepRenderer);
    expect(spy).toHaveBeenCalled();
  });

  it('when the parser throws, the crawler with classifyWithoutNetwork makes no global request', async () => {
    parserThrows();
    const spy = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', spy);
    const r = await crawlSite('https://attacker.example/', 1, undefined, 'ua', [], [], undefined, undefined, deepRenderer, undefined, classifyWithoutNetwork);
    expect(spy).not.toHaveBeenCalled();
    expect(r.stats.renderFailed.length).toBe(1);
  });

  it.each([['is deeply nested', false], ['makes the parser throw', true]])('a full check of a page that %s makes no global request and nothing outside the public address', async (_name, throws) => {
    if (throws) parserThrows();
    const spy = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', spy);
    const net = new FakeNet({ 'attacker.example': ['93.184.216.34'] }, (url): FakeAnswer =>
      url.pathname === '/' ? { status: 200, body: DEEP } : { status: 302, headers: { location: 'http://169.254.169.254/' } });
    const controller = new AbortController();
    const outcome = await runCheck('attacker.example', {
      signal: controller.signal, deadline: Date.now() + 5000, transport: net.transport(controller.signal),
    }).catch(err => ({ thrown: String(err) }));
    controller.abort();
    expect(spy).not.toHaveBeenCalled();
    expect(net.requested.every(x => x.endsWith('@93.184.216.34'))).toBe(true);
    expect(outcome).toBeDefined();
  });
});
