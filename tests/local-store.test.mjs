import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LocalLeadStore} from '../lib/local-store.ts';

test('saved leads survive reopening; rediscovery and failed scans retain reviewed contacts',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'leadhunter-'));
  let db;
  try {
    db=new LocalLeadStore(join(dir,'leads.db'));
    const source={place_id:'osm_node_1',business_name:'Clinic',website_url:'https://clinic.ph',email:null,phone:'09171234567',outreached:false};
    const [lead]=db.saveLeads([source]);
    db.updateLead(lead.id,{email:'hello@clinic.ph',email_validation_status:'valid',outreached:true});
    db.saveLeads([source]);
    db.updateLead(lead.id,{email:null,phone:null});
    db.close(); db=new LocalLeadStore(join(dir,'leads.db'));
    const [saved]=db.listLeads();
    assert.equal(saved.email,'hello@clinic.ph');assert.equal(saved.phone,'09171234567');assert.equal(saved.outreached,true);assert.equal(saved.id,lead.id);
    db.setCache('city',{osm_id:123});assert.deepEqual(db.getCache('city'),{osm_id:123});
  } finally {db?.close();await rm(dir,{recursive:true,force:true});}
});
test('two store connections cannot acquire the same discovery lease; cooldown survives release',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'leadhunter-'));const a=new LocalLeadStore(join(dir,'leads.db'));const b=new LocalLeadStore(join(dir,'leads.db'));
  try {assert.equal(a.claim('nominatim','a'),true);assert.equal(b.claim('nominatim','b'),false);b.release('nominatim','wrong');assert.equal(b.claim('nominatim','b'),false);a.release('nominatim','a');assert.equal(b.claim('nominatim','b'),false);}
  finally {a.close();b.close();await rm(dir,{recursive:true,force:true});}
});
