import test from 'node:test';
import assert from 'node:assert/strict';
import { requireGeocodeResult } from '../lib/location-resolution.ts';

test('fails clearly when geocoding is down instead of returning Bulacan businesses', () => {
  assert.throws(() => requireGeocodeResult(false, [], 'Makati'), /Location lookup is temporarily unavailable/);
});

test('fails when no search location matches instead of substituting another area', () => {
  assert.throws(() => requireGeocodeResult(true, [], 'Makati'), /No location matched/);
});

const polygon={type:'Polygon',coordinates:[[[120.8,14.9],[121,14.9],[121,15.1],[120.8,15.1],[120.8,14.9]]]};
const city={name:'Baliwag',display_name:'Baliwag, Bulacan, Philippines',namedetails:{alt_name:'Baliuag;Baliwag City'},address:{city:'Baliwag',state:'Bulacan',country_code:'ph'},addresstype:'city',osm_type:'relation',osm_id:12743688,boundingbox:['14.9','15.1','120.8','121'],geojson:polygon};
test('uses the exact Philippine boundary when the requested location resolves', () => {
  const result = {...city,name:'Makati',namedetails:{},address:{city:'Makati',state:'Metro Manila',country_code:'ph'}};
  assert.equal(requireGeocodeResult(true, [result], 'Makati'), result);
});
test('never searches a bank building when a city was requested',()=>{
  const bank={...city,name:'Land Bank of the Philippines',namedetails:{},addresstype:'amenity',osm_type:'way',address:{town:'Pulilan',state:'Bulacan',country_code:'ph'}};
  assert.throws(()=>requireGeocodeResult(true,[bank],'Baliuag City, Bulacan, Philippines'),/No location matched/);
  assert.equal(requireGeocodeResult(true,[bank,city],'Baliuag City, Bulacan, Philippines'),city);
});
test('matches historical city aliases but rejects wrong provinces, countries, and missing polygons',()=>{
  assert.equal(requireGeocodeResult(true,[city],'Baliuag City, Bulacan, Philippines'),city);
  for(const patch of [{address:{...city.address,state:'Cavite'}},{address:{...city.address,country_code:'us'}},{geojson:null},{osm_type:'node'},{boundingbox:['NaN','15.1','120','121']}]){
    assert.throws(()=>requireGeocodeResult(true,[{...city,...patch}],'Baliuag City, Bulacan, Philippines'));
  }
});
