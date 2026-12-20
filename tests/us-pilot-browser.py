"""Built-app integration test with local OSM/database fixtures; no live scraping or email."""
import json
import os
import subprocess
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

cache, leads, leases = {}, {}, {}
calls = {'geocode': 0, 'overpass': 0}
query_bodies = []
lock = threading.Lock()

class Backend(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def respond(self, value, status=200):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        parsed = urlparse(self.path)
        params = parse_qs(parsed.query)
        if parsed.path == '/nominatim':
            calls['geocode'] += 1
            assert params['countrycodes'] == ['us']
            assert params['state'] == ['Iowa']
            assert 'LeadHunter' in self.headers['User-Agent']
            return self.respond([{'boundingbox':['41.4','41.7','-93.8','-93.4'],'display_name':'Des Moines, Iowa, USA','address':{'city':'Des Moines','state':'Iowa','country_code':'us'},'osm_type':'relation','osm_id':123}])
        if parsed.path.endswith('/discovery_city_cache'):
            key = params['cache_key'][0].removeprefix('eq.')
            return self.respond([cache[key]] if key in cache else [])
        if parsed.path.endswith('/leads'):
            if 'id' in params:
                lead_id=params['id'][0].removeprefix('eq.')
                return self.respond([lead for lead in leads.values() if lead['id']==lead_id])
            return self.respond(list(leads.values()))
        self.respond({'error':'Unexpected fixture GET'},500)
    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get('content-length',0)))
        if self.path == '/overpass':
            calls['overpass'] += 1
            assert 'LeadHunter' in self.headers['User-Agent']
            query = parse_qs(raw.decode())['data'][0]
            query_bodies.append(query)
            return self.respond({'elements':[
                {'type':'node','id':101,'lat':41.5,'lon':-93.6,'tags':{'name':'Test Iowa Salon','shop':'hairdresser','website':'https://example.com','phone':'5155550100'}},
                {'type':'node','id':102,'lat':41.5,'lon':-93.6,'tags':{'name':'Test Social Salon','shop':'hairdresser','contact:instagram':'https://instagram.com/example','phone':'5155550101'}},
                {'type':'node','id':103,'lat':42.5,'lon':-93.6,'tags':{'name':'Outside city','phone':'5155550102'}},
            ]})
        body = json.loads(raw)
        if self.path.endswith('/claim_discovery_service'):
            with lock:
                service=body['p_service']
                if service in leases: return self.respond(False)
                leases[service]=body['p_owner']
            return self.respond(True)
        if self.path.endswith('/release_discovery_service'):
            with lock:
                if leases.get(body['p_service']) == body['p_owner']: leases.pop(body['p_service'])
            return self.respond(None)
        if self.path.startswith('/rest/v1/discovery_city_cache'):
            cache[body['cache_key']]=body
            return self.respond(None)
        if self.path.startswith('/rest/v1/leads'):
            assert 'resolution=ignore-duplicates' in self.headers['Prefer']
            for item in body:
                if item['place_id'] not in leads:
                    leads[item['place_id']]={**item,'id':item['place_id'],'created_at':'2026-12-20T00:00:00Z'}
            return self.respond(None)
        self.respond({'error':'Unexpected fixture POST'},500)
    def do_PATCH(self):
        parsed=urlparse(self.path)
        params=parse_qs(parsed.query)
        body=json.loads(self.rfile.read(int(self.headers.get('content-length',0))))
        if parsed.path.endswith('/leads'):
            lead_id=params['id'][0].removeprefix('eq.')
            for lead in leads.values():
                if lead['id']==lead_id: lead.update(body)
            return self.respond(None)
        self.respond({'error':'Unexpected fixture PATCH'},500)

server=ThreadingHTTPServer(('127.0.0.1',4192),Backend)
threading.Thread(target=server.serve_forever,daemon=True).start()
env={**os.environ,'NEXT_PUBLIC_SUPABASE_URL':'http://127.0.0.1:4192','NEXT_PUBLIC_SUPABASE_ANON_KEY':'fixture-anon-key','SUPABASE_SERVICE_ROLE_KEY':'fixture-service-key','NOMINATIM_SEARCH_URL':'http://127.0.0.1:4192/nominatim','OVERPASS_URL':'http://127.0.0.1:4192/overpass'}
log=tempfile.TemporaryFile()
process=subprocess.Popen(['node','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','4189'],env=env,stdout=log,stderr=log,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
try:
    for _ in range(60):
        try:
            urllib.request.urlopen('http://127.0.0.1:4189',timeout=1)
            break
        except Exception: time.sleep(.5)
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch()
        page=browser.new_page()
        api=page.request
        bad=api.post('http://127.0.0.1:4189/api/discover',data={'state':'Iowa','city':'All cities'})
        assert bad.status == 400 and calls['geocode']==0
        body={'state':'Iowa','city':'Des Moines','businessType':'salons'}
        first=api.post('http://127.0.0.1:4189/api/discover',data=body)
        assert first.status==200, first.text()
        assert len(first.json()['leads'])==2
        assert first.json()['scope']['city']=='Des Moines'
        leads['osm_node_101']['outreached']=True
        leads['osm_node_101']['email']='hello@example.com'
        second=api.post('http://127.0.0.1:4189/api/discover',data=body)
        assert second.status==200
        assert calls['geocode']==1, 'Subsequent searches must use the stored city boundary'
        assert leads['osm_node_101']['outreached'] is True
        assert leads['osm_node_101']['email']=='hello@example.com'
        social=api.post('http://127.0.0.1:4189/api/enrich',data={'lead_id':'osm_node_102','website_url':'https://instagram.com/example'})
        assert social.status==200 and social.json()['website_audit']['outcome']=='social_only'
        assert leads['osm_node_102']['phone']=='5155550101'
        assert all('out center tags;' in q and '(area.city)(41.4,-93.8,41.7,-93.4)' in q for q in query_bodies)
        leases['overpass']='other-instance'
        blocked=api.post('http://127.0.0.1:4189/api/discover',data=body)
        assert blocked.status==503
        leases.clear()
        page.close()
        for width in (1440,390):
            page=browser.new_page(viewport={'width':width,'height':950},accept_downloads=True)
            errors=[]
            page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto('http://127.0.0.1:4189')
            page.wait_for_load_state('networkidle')
            expect(page.get_by_role('combobox',name='City',exact=True)).to_have_value('Des Moines')
            page.get_by_role('button',name='Search city',exact=True).click()
            expect(page.get_by_text('Test Iowa Salon',exact=True)).to_be_visible()
            assert page.get_by_text('Outside city',exact=True).count()==0
            page.get_by_label('Opportunity priority').select_option('high')
            expect(page.get_by_text('Test Social Salon',exact=True)).to_be_visible()
            assert page.get_by_text('Test Iowa Salon',exact=True).count()==0
            page.locator('summary').click()
            expect(page.get_by_text('Suggested service:',exact=False)).to_be_visible()
            page.get_by_label('Opportunity priority').select_option('ALL')
            page.route('**/api/enrich',lambda route:route.fulfill(json={'email':None,'email_validation_status':'unverified','facebook_url':None,'instagram_url':None,'website_status':'CUSTOM_WEBSITE','website_audit':{'version':1,'checked_at':'2026-12-20T00:00:00Z','url':'https://example.com','http_status':200,'outcome':'checked','score':25,'priority':'medium','findings':[{'code':'viewport_missing','evidence':'No device-width viewport declaration was found.','recommendation':'Review the layout on a phone.','confidence':'needs_review'}]}}))
            page.get_by_role('row').filter(has_text='Test Iowa Salon').get_by_role('button',name='Audit',exact=True).click()
            expect(page.get_by_role('row').filter(has_text='Test Iowa Salon')).to_contain_text('medium opportunity')
            expect(page.get_by_role('row').filter(has_text='Test Iowa Salon')).to_contain_text('hello@example.com')
            with page.expect_download() as download:
                page.get_by_role('button',name='Export CSV',exact=True).click()
            with open(download.value.path(),encoding='utf-8-sig') as exported:
                csv=exported.read()
                assert 'Suggested Services' in csv and 'Review the layout on a phone.' in csv
            page.get_by_role('button',name='Light mode',exact=True).click()
            expect(page.locator('main')).to_have_attribute('data-theme','light')
            page.reload()
            expect(page.get_by_role('button',name='Dark mode',exact=True)).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'No horizontal page overflow'
            assert errors==[], errors
            page.close()
        browser.close()
    print('PASS: city scope, persistent geocode cache, shared lock, contact preservation, priority filters, responsive dashboard, and theme persistence. Local fixtures only.')
finally:
    process.terminate()
    try: process.wait(timeout=10)
    except subprocess.TimeoutExpired: process.kill()
    server.shutdown()
    log.close()
