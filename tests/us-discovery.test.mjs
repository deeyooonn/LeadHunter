import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveScope, validateGeocode, buildCityQuery, mapCityLeads } from '../lib/us-discovery.ts';

test('requires a single supported Iowa city, not a statewide or arbitrary query', () => {
  assert.equal(resolveScope({state:'Iowa',city:'Des Moines'}).city,'Des Moines');
  for (const body of [{state:'Iowa'}, {state:'Iowa',city:'All cities'}, {state:'Nebraska',city:'Omaha'}, {searchQuery:'Philippines'}]) {
    assert.throws(() => resolveScope(body), /city|Iowa/i);
  }
});
const scope = {city:'Des Moines',state:'Iowa',code:'IA'};
const result = {boundingbox:['41.4','41.7','-93.8','-93.4'],address:{city:'Des Moines',state:'Iowa',country_code:'us'},display_name:'Des Moines, Iowa, USA',osm_type:'relation',osm_id:123};
test('rejects wrong city/state/country and invalid or statewide bounds', () => {
  assert.deepEqual(validateGeocode(result,scope).bbox,[41.4,41.7,-93.8,-93.4]);
  for (const changed of [{address:{...result.address,city:'Waukee'}},{address:{...result.address,state:'Nebraska'}},{address:{...result.address,country_code:'ph'}},{boundingbox:['0','90','-180','180']},{boundingbox:['NaN','41','-94','-93']}]) {
    assert.throws(() => validateGeocode({...result,...changed},scope));
  }
});
test('queries all OSM object types within both the city area and bounding box', () => {
  const query=buildCityQuery([41.4,41.7,-93.8,-93.4],'all',3600000123);
  assert.match(query,/\[out:json\]\[timeout:60\]/);
  assert.match(query,/nwr/);
  assert.match(query,/plumber/);
  assert.match(query,/pet_grooming/);
  assert.match(query,/\(area\.city\)\(41\.4,-93\.8,41\.7,-93\.4\)/);
  assert.match(query,/out center tags;/);
  assert.throws(()=>buildCityQuery([0,90,-180,180],'all'),/bound/i);
});
test('drops outside coordinates and conflicting city tags while retaining contact signals', () => {
  const base={type:'node',lat:41.5,lon:-93.6,tags:{name:'Local salon',shop:'hairdresser','contact:instagram':'https://instagram.com/local',email:'hello@example.com'}};
  const rows=mapCityLeads([
    {...base,id:1}, {...base,id:2,lat:42}, {...base,id:3,tags:{...base.tags,'addr:city':'Waukee'}},
    {...base,id:4,tags:{name:'No contacts'}}, {...base,id:1},
  ],[41.4,41.7,-93.8,-93.4],scope);
  assert.equal(rows.length,1);
  assert.equal(rows[0].instagram_url,'https://instagram.com/local');
  assert.equal(rows[0].email,'hello@example.com');
  assert.equal(rows[0].email_validation_status,'unverified');
  assert.equal(rows[0].website_status,'FB_ONLY');
});
