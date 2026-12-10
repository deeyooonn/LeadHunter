import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPublicUrl, readBoundedText } from '../lib/safe-url.ts';

test('rejects local and private website destinations before fetching', async () => {
  await assert.rejects(fetchPublicUrl('http://127.0.0.1/admin', { fetchImpl: async () => new Response('should not fetch') }), /public/);
  await assert.rejects(fetchPublicUrl('http://internal.local/', { fetchImpl: async () => new Response('should not fetch') }), /public website URL/);
});

test('resolves hostnames and rejects them if any DNS answer is private', async () => {
  await assert.rejects(fetchPublicUrl('https://shop.example.ph', {
    lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.2', family: 4 }],
    fetchImpl: async () => new Response('should not fetch'),
  }), /public address/);
});

test('revalidates redirects so public websites cannot redirect the scraper to private hosts', async () => {
  let calls = 0;
  await assert.rejects(fetchPublicUrl('https://shop.example.ph', {
    lookup: async (host) => host === 'shop.example.ph'
      ? [{ address: '93.184.216.34', family: 4 }]
      : [{ address: '127.0.0.1', family: 4 }],
    fetchImpl: async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: 'http://internal.example/' } });
    },
  }), /public address/);
  assert.equal(calls, 1);
});

test('follows a bounded public redirect chain and returns its final response', async () => {
  let calls = 0;
  const response = await fetchPublicUrl('https://shop.example.ph', {
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async () => ++calls === 1
      ? new Response(null, { status: 301, headers: { location: '/contact' } })
      : new Response('ok', { status: 200 }),
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test('limits website response size before parsing HTML', async () => {
  const response = new Response('123456', { headers: { 'content-length': '6' } });
  await assert.rejects(readBoundedText(response, 5), /too large/);
});
