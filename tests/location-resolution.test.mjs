import test from 'node:test';
import assert from 'node:assert/strict';
import { requireGeocodeResult } from '../lib/location-resolution.ts';

test('fails clearly when geocoding is down instead of returning Bulacan businesses', () => {
  assert.throws(() => requireGeocodeResult(false, [], 'Makati'), /Location lookup is temporarily unavailable/);
});

test('fails when no search location matches instead of substituting another area', () => {
  assert.throws(() => requireGeocodeResult(true, [], 'Makati'), /No location matched/);
});

test('uses the first geocoding match when the requested location resolves', () => {
  const result = { display_name: 'Makati, Metro Manila', osm_type: 'relation', osm_id: 1 };
  assert.equal(requireGeocodeResult(true, [result], 'Makati'), result);
});
