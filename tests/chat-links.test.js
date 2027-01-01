import test from 'node:test';
import assert from 'node:assert/strict';
import { chatLinkParts } from '../src/chat-links.js';

function check(body, links) {
  const parts = chatLinkParts(body);
  assert.equal(parts.map(part => part.text).join(''), body);
  assert.deepEqual(parts.filter(part => part.href), links);
}

test('link-only and mixed messages preserve the full original text and URL parameters', () => {
  const url = 'https://example.com/route?a=1&b=%2Fpark#meeting';
  check(url, [{ text: url, href: url }]);
  check('See ' + url + '\nthen http://example.org/path and WWW.example.net.', [
    { text: url, href: url },
    { text: 'http://example.org/path', href: 'http://example.org/path' },
    { text: 'WWW.example.net', href: 'https://WWW.example.net' }
  ]);
});

test('sentence punctuation and wrapping delimiters remain text, while balanced URL brackets remain clickable', () => {
  check('«https://example.com/route». (https://example.com/wiki/Place_(city)), [http://[::1]:3000/a].', [
    { text: 'https://example.com/route', href: 'https://example.com/route' },
    { text: 'https://example.com/wiki/Place_(city)', href: 'https://example.com/wiki/Place_(city)' },
    { text: 'http://[::1]:3000/a', href: 'http://[::1]:3000/a' }
  ]);
});

test('plain text, unsupported schemes, malformed URLs and email addresses are not converted to links', () => {
  check('hello@www.example.com javascript:alert(1) javascript:https://example.org ftp://www.example.org data:text/html,hi https://? https://.\n<svg onload=alert(1)>', []);
  check('No links here.\n', []);
  check('', []);
});
