import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('shared database leases serialize discovery, enforce cooldown, and protect cached locations',async()=>{
  const db=new PGlite();
  try {
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE TABLE public.leads(id uuid PRIMARY KEY); GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;');
    await db.exec(await readFile(new URL('../supabase/migrations/003_us_city_audits.sql',import.meta.url),'utf8'));
    const owner='00000000-0000-0000-0000-000000000001';
    const other='00000000-0000-0000-0000-000000000002';
    const claim=async(service,id)=> (await db.query('SELECT public.claim_discovery_service($1,$2) AS ok',[service,id])).rows[0].ok;
    await db.exec('SET ROLE service_role');
    assert.equal(await claim('nominatim',owner),true);
    assert.equal(await claim('nominatim',other),false,'another instance cannot geocode concurrently');
    await db.query('SELECT public.release_discovery_service($1,$2)',['nominatim',other]);
    assert.equal(await claim('nominatim',other),false,'a different owner cannot release the lease');
    await db.query('SELECT public.release_discovery_service($1,$2)',['nominatim',owner]);
    assert.equal(await claim('nominatim',other),false,'release does not bypass the one-second cooldown');
    await db.exec("UPDATE public.discovery_service_leases SET next_allowed_at=now()-interval '1 second' WHERE service='nominatim'");
    assert.equal(await claim('nominatim',other),true);
    assert.equal(await claim('overpass',owner),true);
    assert.equal(await claim('overpass',other),false,'Overpass is also globally serialized');
    await db.exec("INSERT INTO public.discovery_city_cache(cache_key,geocode) VALUES ('us:IA:des moines','{}')");
    for(const role of ['anon','authenticated']) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`);
      await assert.rejects(claim('overpass',other),/permission denied/i);
      await assert.rejects(db.query('SELECT * FROM public.discovery_city_cache'),/permission denied/i);
    }
  } finally {await db.close();}
});
