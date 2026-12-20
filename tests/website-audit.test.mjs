import test from 'node:test';
import assert from 'node:assert/strict';
import { auditWebsite, isSocialUrl } from '../lib/website-audit.ts';

test('classifies social hosts without matching deceptive hostnames',()=>{
  assert.equal(isSocialUrl('https://www.instagram.com/business'),true);
  assert.equal(isSocialUrl('https://facebook.com.evil.example/business'),false);
  assert.equal(isSocialUrl('https://example.com/facebook.com'),false);
});
test('blocked requests and timeouts are unknown, not proven broken websites',()=>{
  for (const status of [null,403,429,503]) {
    const audit=auditWebsite({url:'https://example.com',status,html:''});
    assert.equal(audit.outcome,'needs_review');
    assert.equal(audit.priority,'review');
    assert.equal(audit.findings.some(f=>f.code==='broken_link'),false);
  }
  assert.equal(auditWebsite({url:'https://example.com',status:404,html:''}).outcome,'broken');
});
test('offers evidence-based mobile and conversion improvements without claiming a visual audit',()=>{
  const audit=auditWebsite({url:'https://example.com',status:200,html:'<html><head><title>Local salon</title></head><body><h1>Welcome</h1><p>Call our salon to book your next visit.</p></body></html>'});
  assert.ok(audit.findings.some(f=>f.code==='viewport_missing' && f.confidence==='needs_review'));
  assert.ok(audit.findings.some(f=>f.code==='contact_path_missing'));
  assert.ok(audit.findings.every(f=>f.evidence && f.recommendation));
});
test('modern static HTML does not get a high opportunity score or an old-site claim',()=>{
  const audit=auditWebsite({url:'https://example.com',status:200,html:'<html><head><title>Local salon</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Local salon appointments"></head><body><h1>Local salon</h1><p>Visit our salon for a haircut. Our team is here to help you look your best.</p><a href="tel:1234567890">Call</a><a href="/book">Book now</a><footer>Copyright 2015</footer></body></html>'});
  assert.equal(audit.priority,'low');
  assert.equal(audit.findings.some(f=>f.code==='outdated'),false);
});

test('legacy presentation markup is a review signal, not proof of an outdated business',()=>{
  const audit=auditWebsite({url:'https://example.com',status:200,html:'<body><font>Welcome to our local business. Please call our office for service and appointments.</font></body>'});
  assert.equal(audit.findings.find(f=>f.code==='legacy_markup')?.confidence,'needs_review');
});
