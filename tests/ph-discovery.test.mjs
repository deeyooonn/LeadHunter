import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveScope, validateGeocode, buildCityQuery, mapCityLeads} from '../lib/ph-discovery.ts';

const scope = {city:'Bacoor City',province:'Cavite'};
const boundary = {type:'Polygon',coordinates:[[[120.9,14.3],[121,14.3],[121,14.5],[120.9,14.5],[120.9,14.3]]]};
const result = {name:'Bacoor',boundingbox:['14.3','14.5','120.9','121'],display_name:'Bacoor, Cavite, Philippines',address:{city:'Bacoor',state:'Cavite',country_code:'ph'},osm_type:'relation',osm_id:123,addresstype:'city',geojson:boundary};
test('accepts a Philippine city and province while rejecting invented and broad searches',()=>{
  assert.equal(resolveScope(scope).city,'Bacoor City');
  for(const input of [{province:'Cavite'},{province:'Cavite',city:'Quezon City'},{province:'Cavite',city:'All Cities & Municipalities'},{province:'Iowa',city:'Waukee'},{province:123,city:[]}]) assert.throws(()=>resolveScope(input));
});
test('matches city aliases but never accepts a different province, country, or barangay',()=>{
  assert.equal(validateGeocode(result,scope).areaId,3600000123);
  for(const patch of [{address:{...result.address,state:'Laguna'}},{address:{...result.address,country_code:'us'}},{name:'Imus',address:{...result.address,city:'Imus'}},{addresstype:'village'},{geojson:null}]) assert.throws(()=>validateGeocode({...result,...patch},scope));
});
test('bounds every query to the selected city and supports Philippine service businesses',()=>{
  const q=buildCityQuery([14.3,14.5,120.9,121],'dentists',3600000123);
  assert.match(q,/dentist/);assert.match(q,/\(area.city\)\(14.3,120.9,14.5,121\)/);
  assert.throws(()=>buildCityQuery([0,90,-180,180],'all',3600000123));
  assert.throws(()=>buildCityQuery([14.3,14.5,120.9,121],'bad',3600000123));
});
test('retains reachable no-website leads, removes duplicates and excludes polygon holes',()=>{
  const polygon={...boundary,coordinates:[...boundary.coordinates,[[120.94,14.34],[120.96,14.34],[120.96,14.36],[120.94,14.36],[120.94,14.34]]]};
  const base={type:'node',lat:14.4,lon:120.95,tags:{name:'Local clinic',amenity:'clinic',phone:'09171234567','addr:city':'Bacoor'}};
  const leads=mapCityLeads([{...base,id:1},{...base,id:1},{...base,id:2,lat:14.35},{...base,id:3,lat:15},{...base,id:4,tags:{...base.tags,'addr:city':'Imus'}}],[14.3,14.5,120.9,121],scope,polygon);
  assert.equal(leads.length,1);assert.equal(leads[0].website_status,'NO_WEBSITE');assert.match(leads[0].address,/Philippines/);assert.equal(leads[0].phone,'09171234567');
});
test('mobile-only business listings remain reachable prospects',()=>{
  const leads=mapCityLeads([{type:'node',id:9,lat:14.4,lon:120.95,tags:{name:'Dental clinic',mobile:'+63 917 630 7982'}}],[14.3,14.5,120.9,121],scope,boundary);
  assert.equal(leads.length,1);assert.equal(leads[0].phone,'+63 917 630 7982');
});
test('capital labels in dropdowns do not prevent exact city matching',()=>{
  const imus={...result,name:'Imus',address:{...result.address,city:'Imus'}};
  assert.equal(validateGeocode(imus,{province:'Cavite',city:'Imus City (Capital)'}).areaId,3600000123);
});
test('OSM social handles become real profile links instead of invented website hosts',()=>{
  const rows=mapCityLeads([
    {type:'node',id:1,lat:14.4,lon:120.95,tags:{name:'Salon',facebook:'tacobeast.ph'}},
    {type:'node',id:2,lat:14.4,lon:120.95,tags:{name:'Cafe',instagram:'@localcafe'}},
    {type:'node',id:3,lat:14.4,lon:120.95,tags:{name:'Shop',facebook:'123456789'}},
    {type:'node',id:4,lat:14.4,lon:120.95,tags:{name:'Unsafe',facebook:'https://facebook.com.evil.test/login'}},
    {type:'node',id:5,lat:14.4,lon:120.95,tags:{name:'Legacy page',facebook:'local-shop-123456'}},
    {type:'node',id:6,lat:14.4,lon:120.95,tags:{name:'Shared page',facebook:'share/1EEKEeMLP1'}},
  ],[14.3,14.5,120.9,121],scope,boundary);
  assert.equal(rows.length,5);
  assert.equal(rows[0].facebook_url,'https://www.facebook.com/tacobeast.ph');
  assert.equal(rows[1].instagram_url,'https://www.instagram.com/localcafe');
  assert.equal(rows[2].facebook_url,'https://www.facebook.com/profile.php?id=123456789');
  assert.equal(rows[3].facebook_url,'https://www.facebook.com/local-shop-123456');
  assert.equal(rows[4].facebook_url,'https://www.facebook.com/share/1EEKEeMLP1');
});
