"""Built-app checks against local map fixtures and real SQLite; no external scraping or messages."""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect
sys.stdout.reconfigure(encoding='utf-8')

calls = {'geocode': 0, 'overpass': 0}
fail_overpass = False
polygon = {'type':'Polygon','coordinates':[[[120.9,14.3],[121,14.3],[121,14.5],[120.9,14.5],[120.9,14.3]]]}
def business(identifier, name, **tags):
    return {'type':'node','id':identifier,'lat':14.4,'lon':120.95,'tags':{'name':name,'shop':'hairdresser',**tags}}

class Backend(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def respond(self, value, status=200):
        body=json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        params=parse_qs(urlparse(self.path).query)
        calls['geocode']+=1
        assert params['countrycodes']==['ph'] and params['q']==['Bacoor, Cavite, Philippines']
        assert params['polygon_geojson']==['1'] and 'github.com/deeyooonn/LeadHunter' in self.headers['User-Agent']
        self.respond([{'name':'Bacoor','boundingbox':['14.3','14.5','120.9','121'],'display_name':'Bacoor, Cavite, Philippines','address':{'city':'Bacoor','state':'Cavite','country_code':'ph'},'osm_type':'relation','osm_id':123,'addresstype':'city','geojson':polygon}])
    def do_POST(self):
        calls['overpass']+=1
        data=parse_qs(self.rfile.read(int(self.headers['Content-Length'])).decode())['data'][0]
        assert '(area.city)(14.3,120.9,14.5,121)' in data
        if fail_overpass: return self.respond({'error':'fixture unavailable'},503)
        self.respond({'elements':[
            business(1,'Test Local Clinic',website='https://clinic.example.com',phone='09171234567',email='hello@clinic.ph'),
            business(2,'Test Social Salon',facebook='https://facebook.com/localsalon'),
            business(3,'=SUM(1+1)',facebook='https://facebook.com/othersalon'),
            business(4,'Test Mobile Clinic',mobile='09181234567'),
            business(5,'Test Other Website',website='https://other.example.com'),
            {**business(6,'Outside city',phone='09171234567'),'lat':15},
            business(7,'No way to contact'),business(1,'Duplicate',phone='09171234567'),
        ]})

server=ThreadingHTTPServer(('127.0.0.1',4192),Backend)
threading.Thread(target=server.serve_forever,daemon=True).start()
base='http://127.0.0.1:4189'
with tempfile.TemporaryDirectory(prefix='leadhunter-browser-') as data_dir:
    env={**os.environ,'LEADHUNTER_STORAGE':'local','LEADHUNTER_DATA_DIR':data_dir,'NOMINATIM_SEARCH_URL':'http://127.0.0.1:4192/nominatim','OVERPASS_URL':'http://127.0.0.1:4192/overpass'}
    env.pop('VERCEL',None)
    log=tempfile.TemporaryFile()
    def launch():
        child=subprocess.Popen(['node','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','4189'],env=env,stdout=log,stderr=log,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
        for _ in range(100):
            try:
                urllib.request.urlopen(base,timeout=1)
                return child
            except Exception: time.sleep(.2)
        raise RuntimeError('Test server did not start')
    process=launch()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch()
            context=browser.new_context(accept_downloads=True)
            api=context.request
            assert api.post(base+'/api/discover',data={'province':'Cavite','city':'Quezon City'}).status==400
            assert calls['geocode']==0
            body={'province':'Cavite','city':'Bacoor City','businessType':'all'}
            first=api.post(base+'/api/discover',data=body)
            assert first.status==200,first.text()
            leads=first.json()['leads'];assert len(leads)==5
            assert api.post(base+'/api/discover',data=body).status==200
            assert calls=={'geocode':1,'overpass':1},calls
            social=next(x for x in leads if x['business_name']=='Test Social Salon')
            checked=api.post(base+'/api/enrich',data={'lead_id':social['id'],'website_url':social['facebook_url']})
            assert checked.status==200 and checked.json()['website_audit']['outcome']=='social_only'
            assert api.post(base+'/api/enrich',data={'lead_id':social['id'],'website_url':'https://unrelated.ph'}).status==400
            for width in (1440,390):
                page=context.new_page()
                page.set_viewport_size({'width':width,'height':1000})
                errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto(base)
                expect(page.get_by_text('Test Local Clinic',exact=True)).to_be_visible()
                expect(page.get_by_role('combobox',name='City / municipality',exact=True)).to_have_value('Bacoor City')
                page.get_by_role('button',name='Search city',exact=True).click()
                expect(page.get_by_text('Bacoor, Cavite, Philippines',exact=True)).to_be_visible()
                assert page.get_by_text('Outside city',exact=True).count()==0
                page.get_by_label('Opportunity priority').select_option('high')
                expect(page.get_by_text('Test Social Salon',exact=True)).to_be_visible()
                assert page.get_by_text('Test Local Clinic',exact=True).count()==0
                with page.expect_download() as event:
                    page.get_by_role('button',name='Export CSV',exact=True).click()
                exported=Path(event.value.path()).read_text(encoding='utf-8-sig')
                assert 'Test Social Salon' in exported and 'Test Local Clinic' not in exported
                assert "'=SUM(1+1)" in exported,'CSV must neutralize formula cells'
                page.get_by_label('Opportunity priority').select_option('ALL')
                page.route('**/api/enrich',lambda route:route.fulfill(json={'email':None,'phone':None,'email_validation_status':'unverified','facebook_url':None,'instagram_url':None,'website_status':'CUSTOM_WEBSITE','website_audit':{'version':1,'checked_at':'2026-12-24T00:00:00Z','url':'https://clinic.example.com','http_status':200,'outcome':'checked','score':25,'priority':'medium','findings':[]}}))
                row=page.get_by_role('row').filter(has_text='Test Local Clinic')
                row.get_by_role('button',name='Audit',exact=True).click()
                expect(row).to_contain_text('medium opportunity')
                expect(row).to_contain_text('hello@clinic.ph');expect(row).to_contain_text('09171234567')
                page.unroute('**/api/enrich')
                page.get_by_role('button',name='Saved leads',exact=True).click()
                expect(row).to_contain_text('Not audited yet')
                pending=[];page.route('**/api/enrich',lambda route:pending.append(route))
                page.get_by_role('button',name='Audit websites',exact=True).click()
                expect(page.get_by_role('button',name='Stop checks',exact=True)).to_be_visible()
                page.wait_for_function("document.querySelectorAll('svg.animate-spin').length >= 1")
                page.get_by_role('button',name='Stop checks',exact=True).click()
                expect(page.get_by_text('Stopped. 0 checked.',exact=True)).to_be_visible()
                assert len(pending)<=2,'Bulk checking must be bounded'
                page.unroute('**/api/enrich')
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),'Page overflow'
                page.get_by_role('button',name='Light mode',exact=True).click()
                page.reload();expect(page.get_by_role('button',name='Dark mode',exact=True)).to_be_visible()
                page.get_by_role('button',name='Dark mode',exact=True).click()
                Path('artifacts').mkdir(exist_ok=True)
                page.screenshot(path=f'artifacts/ph-dashboard-{width}.png',full_page=True,animations='disabled')
                assert errors==[],errors
                page.close()
            fail_overpass=True
            bad=api.post(base+'/api/discover',data={**body,'businessType':'salons'})
            assert bad.status==503,bad.text()
            assert len(api.get(base+'/api/discover').json()['leads'])==5
            process.terminate();process.wait(timeout=10);process=launch()
            restored=api.get(base+'/api/discover').json()['leads']
            assert len(restored)==5
            assert next(x for x in restored if x['id']==social['id'])['website_audit']['outcome']=='social_only'
            browser.close()
        print('PASS: Philippine city discovery, cache, real SQLite persistence across restart, social audit, safe filtered CSV, contact retention, two-worker stop, desktop/mobile, theme, and provider errors.')
    except Exception:
        log.seek(0);print(log.read().decode(errors='replace')[-6000:]);raise
    finally:
        process.terminate()
        try: process.wait(timeout=10)
        except subprocess.TimeoutExpired: process.kill();process.wait()
        server.shutdown();log.close()
