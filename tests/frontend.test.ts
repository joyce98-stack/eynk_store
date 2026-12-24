import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Script } from 'node:vm';
import { GET } from '../src/app/[[...site]]/route';

const pages = [
  'index',
  'shop',
  'product',
  'cart',
  'checkout',
  'order-success',
  'myorders',
  'order',
  'sign-in',
  'register',
  'forgot-password',
  'password-reset',
  'change-password',
  'account',
  'notifications',
  'dashboard',
  'products',
  'product-edit',
  'quick-add',
  'categories',
  'pricing',
  'orders',
  'order-detail',
  'deliveries',
  'customers',
  'reports',
  'staff',
  'settings',
  'my-deliveries',
];

function serve(...site: string[]) {
  const req = new Request('http://localhost/' + site.join('/'));
  return GET(req, { params: Promise.resolve({ site }) });
}

test('every EYNK screen is a real document with one shared browser script and editable stylesheet', async () => {
  const files = await readdir('frontend');
  assert.deepEqual(files.filter((name) => /\.(css|js)$/.test(name)).sort(), ['app.js', 'style.css']);
  const script = await readFile('frontend/app.js', 'utf8');
  assert.doesNotThrow(() => new Script(script));
  for (const page of pages) {
    const html = await readFile(`frontend/${page}.html`, 'utf8');
    assert.match(html, /<!doctype html>/i, page);
    assert.ok(html.includes(`data-page="${page}"`), page);
    assert.equal(html.match(/<script\b/gi)?.length, 1, page);
    assert.ok(html.includes('src="app.js"') && html.includes('href="style.css"'), page);
    assert.match(html, /<main\b[^>]*>[\s\S]*?<h1\b[\s\S]*?<\/main>/i, page);
    assert.doesNotMatch(html, /<iframe|http-equiv="refresh"|__NEXT_DATA__|<script[^>]*type="text\/jsx"/i, page);
    for (const [, target] of html.matchAll(/(?:href|src)="([^"?#]+)/g)) {
      if (target.startsWith('https://')) continue;
      assert.ok(!target.startsWith('/'), `${page}: use relative paths for the standalone server`);
      assert.ok((await serve(...target.split('/'))).ok, `${page}: missing ${target}`);
    }
  }
});

test('.html URLs, clean aliases and frontend/ URLs all serve the document itself, not redirects', async () => {
  const index = await readFile('frontend/index.html', 'utf8');
  assert.equal(await (await serve()).text(), index);
  for (const page of pages) {
    const source = await readFile(`frontend/${page}.html`, 'utf8');
    for (const parts of [[page], [`${page}.html`], ['frontend', `${page}.html`]]) {
      const response = await serve(...parts);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') ?? '', /^text\/html/);
      assert.equal(await response.text(), source);
    }
  }
});

test('missing pages are readable and the web file server is limited to public files', async () => {
  const response = await serve('missing-page.html');
  assert.equal(response.status, 404);
  assert.match(await response.text(), /Page not found/);
  for (const parts of [['.env'], ['package.json'], ['backend', 'lib', 'auth.ts'], ['images', '..', 'app.js']]) {
    assert.equal((await serve(...parts)).status, 404);
  }
});
