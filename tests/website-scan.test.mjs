import test from 'node:test';
import assert from 'node:assert/strict';
import {scanWebsite,extractContacts} from '../lib/website-scan.ts';

test('extracts structured contacts and rejects fake social hosts and sharing links',()=>{
  const result=extractContacts(`<script type="application/ld+json">{"@type":"Dentist","email":"hello@dentist.ph","telephone":"0917 123 4567"}</script><a href="https://facebook.com.evil.test/shop">fake</a><a href="https://facebook.com/sharer.php?u=x">share</a><a href="https://www.facebook.com/localclinic">real</a>`, 'https://dentist.ph/');
  assert.deepEqual(result.emails,['hello@dentist.ph']);assert.equal(result.phone,'+639171234567');assert.equal(result.facebook_url,'https://www.facebook.com/localclinic');
});
test('follows bounded same-site contact pages and keeps a usable alternate email',async()=>{
  const visited=[];
  const result=await scanWebsite('https://clinic.ph/',{
    fetcher:async(url)=>{visited.push(url);return new Response(url.endsWith('/contact') ? '<p>Contact our reception team about appointments.</p><a href="mailto:hello@clinic.ph">Email</a><a href="tel:09171234567">Call</a>' : '<title>Clinic</title><p>Welcome to our local clinic. We care for your family.</p><a href="mailto:bad@closed.ph">Email</a><a href="/contact">Contact</a><a href="https://other.ph/contact">Other company</a>',{headers:{'content-type':'text/html'}});},
    checkEmail:async(email)=>({email,valid:email==='hello@clinic.ph',reason:email==='hello@clinic.ph'?null:'no_mx'}),
  });
  assert.deepEqual(visited,['https://clinic.ph/','https://clinic.ph/contact']);assert.equal(result.email,'hello@clinic.ph');assert.equal(result.email_validation_status,'valid');assert.equal(result.phone,'+639171234567');assert.equal(result.website_audit.outcome,'checked');
});
test('a failed contact page does not discard contacts already found on the homepage',async()=>{
  const result=await scanWebsite('https://clinic.ph/',{fetcher:async(url)=>{if(url.endsWith('/contact')) throw new Error('timeout');return new Response('<p>Welcome to our local clinic and book your appointment today.</p><a href="mailto:hello@clinic.ph">Email</a><a href="/contact">Contact</a>',{headers:{'content-type':'text/html'}});},checkEmail:async(email)=>({email,valid:true,reason:null})});
  assert.equal(result.email,'hello@clinic.ph');assert.equal(result.website_status,'CUSTOM_WEBSITE');
});
test('social profiles are classified without fetching; access failures require manual review',async()=>{
  const social=await scanWebsite('https://facebook.com/local',{fetcher:async()=>{throw new Error('must not fetch');}});
  assert.equal(social.website_audit.outcome,'social_only');
  const blocked=await scanWebsite('https://clinic.ph/',{fetcher:async()=>new Response('Forbidden',{status:403})});
  assert.equal(blocked.website_audit.outcome,'needs_review');assert.notEqual(blocked.website_status,'DEAD_LINK');
});
