import test from 'node:test';
import assert from 'node:assert/strict';
import { getTechnologyOverpassFilters } from '../lib/technology.ts';

test('technology discovery includes IT offices, computer/electronics shops, mobile phones and repair shops', () => {
  const filters = getTechnologyOverpassFilters('(14.6,120.6,15.2,121.2)').join('\n');
  assert.match(filters, /\["office"="it"\]/);
  assert.match(filters, /\["shop"~"computer\|electronics\|mobile_phone"\]/);
  assert.match(filters, /\["craft"="electronics_repair"\]/);
  assert.match(filters, /\(14\.6,120\.6,15\.2,121\.2\)/);
});
