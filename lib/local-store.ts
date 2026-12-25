import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Lead,LeadInsert} from '../types/lead';

/** Durable, single-machine storage. SQLite transactions also coordinate Next route workers. */
export class LocalLeadStore {
  private db:DatabaseSync;
  constructor(path:string) {
    mkdirSync(dirname(path),{recursive:true});
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS leads(id TEXT PRIMARY KEY,place_id TEXT UNIQUE NOT NULL,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cache(key TEXT PRIMARY KEY,data TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS leases(service TEXT PRIMARY KEY,owner TEXT,until INTEGER NOT NULL,next INTEGER NOT NULL);`);
  }
  close(){this.db.close();}
  listLeads():Lead[]{return this.db.prepare('SELECT data FROM leads ORDER BY rowid DESC LIMIT 5000').all().map(r=>JSON.parse(String(r.data)) as Lead);}
  getLead(id:string):Lead|null {const r=this.db.prepare('SELECT data FROM leads WHERE id=?').get(id);return r ? JSON.parse(String(r.data)) as Lead : null;}
  saveLeads(leads:LeadInsert[]):Lead[] {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const rows=leads.map(source=>{
        const lead={...source,id:randomUUID(),created_at:new Date().toISOString()};
        this.db.prepare('INSERT OR IGNORE INTO leads(id,place_id,data) VALUES(?,?,?)').run(lead.id,lead.place_id,JSON.stringify(lead));
        return JSON.parse(String(this.db.prepare('SELECT data FROM leads WHERE place_id=?').get(lead.place_id)!.data)) as Lead;
      });
      this.db.exec('COMMIT');return rows;
    } catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  updateLead(id:string,patch:Partial<Lead>):Lead|null {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const previous=this.getLead(id);
      if(!previous){this.db.exec('COMMIT');return null;}
      const next={...previous,...patch,id:previous.id,place_id:previous.place_id};
      for(const key of ['email','phone','facebook_url','instagram_url'] as const) if(!patch[key]) next[key]=previous[key];
      if(!patch.email){next.email_validation_status=previous.email_validation_status;next.email_validation_reason=previous.email_validation_reason;next.email_validated_at=previous.email_validated_at;}
      this.db.prepare('UPDATE leads SET data=? WHERE id=?').run(JSON.stringify(next),id);
      this.db.exec('COMMIT');return next;
    } catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  getCache<T>(key:string):T|null {const r=this.db.prepare('SELECT data FROM cache WHERE key=? AND expires>?').get(key,Date.now());return r ? JSON.parse(String(r.data)) as T : null;}
  setCache(key:string,value:unknown,ttlMs=30*24*60*60*1000) {
    this.db.prepare('INSERT INTO cache(key,data,expires) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data,expires=excluded.expires').run(key,JSON.stringify(value),Date.now()+ttlMs);
  }
  claim(service:string,owner:string):boolean {
    const now=Date.now();
    const r=this.db.prepare(`INSERT INTO leases(service,owner,until,next) VALUES(?,?,?,?)
      ON CONFLICT(service) DO UPDATE SET owner=excluded.owner,until=excluded.until,next=excluded.next
      WHERE leases.until<=? AND leases.next<=?`).run(service,owner,now+120000,now+1100,now,now);
    return r.changes===1;
  }
  release(service:string,owner:string){this.db.prepare('UPDATE leases SET until=?,next=?,owner=NULL WHERE service=? AND owner=?').run(Date.now(),Date.now()+1100,service,owner);}
}
let local:LocalLeadStore|undefined;
export function usesLocalStorage(){return process.env.LEADHUNTER_STORAGE==='local' || (!process.env.LEADHUNTER_STORAGE && !process.env.VERCEL);}
export function localStore(){
  if(process.env.VERCEL) throw new Error('Local storage requires a persistent computer or server. Use Supabase for Vercel.');
  return local ??=new LocalLeadStore(resolve(process.env.LEADHUNTER_DATA_DIR || '.data','leadhunter.db'));
}
