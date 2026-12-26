"""Regression for the Baliuag -> bank-building lookup, using local providers and legacy storage."""
import json,os,subprocess,sys,tempfile,threading,time,urllib.request
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import parse_qs,urlparse
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
sys.stdout.reconfigure(encoding='utf-8')
counts={'geocode':0,'overpass':0,'legacy_saves':0}
saved={'osm_node_1':{'id':'existing-lead','place_id':'osm_node_1','business_name':'Local Technology Shop','email':'owner@localbusiness.ph','outreached':True,'website_status':'NO_WEBSITE'}}
polygon={'type':'Polygon','coordinates':[[[120.8,14.9],[121,14.9],[121,15.1],[120.8,15.1],[120.8,14.9]]]}
city={'name':'Baliwag','display_name':'Baliwag, Bulacan, Philippines','namedetails':{'alt_name':'Baliuag;Baliwag City'},'address':{'city':'Baliwag','state':'Bulacan','country_code':'ph'},'addresstype':'city','osm_type':'relation','osm_id':12743688,'boundingbox':['14.9','15.1','120.8','121'],'geojson':polygon}
bank={**city,'name':'Land Bank of the Philippines','namedetails':{},'addresstype':'amenity','osm_type':'way','osm_id':397042465,'address':{'town':'Pulilan','state':'Bulacan','country_code':'ph'}}
class Backend(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def respond(self,value,status=200):
        body=json.dumps(value).encode();self.send_response(status);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
    def do_GET(self):
        if self.path.startswith('/rest/v1/leads'):return self.respond(list(saved.values()))
        counts['geocode']+=1
        params=parse_qs(urlparse(self.path).query)
        assert params['countrycodes']==['ph'] and params['polygon_geojson']==['1']
        if params['q']==['Baliuag, Bulacan, Philippines']:return self.respond([bank,city])
        self.respond([bank])
    def do_POST(self):
        raw=self.rfile.read(int(self.headers['content-length']))
        if self.path=='/overpass':
            counts['overpass']+=1
            q=parse_qs(raw.decode())['data'][0]
            assert 'area(3612743688)' in q and '(area.searchArea)(14.9,120.8,15.1,121)' in q
            if 'hairdresser' in q:return self.respond({'elements':[],'remark':'runtime error: Query timed out'})
            assert 'nwr["office"="it"]' in q
            return self.respond({'elements':[
                {'type':'node','id':1,'lat':15,'lon':120.9,'tags':{'name':'Local Technology Shop','shop':'computer','phone':'09171234567'}},
                {'type':'relation','id':2,'center':{'lat':15,'lon':120.91},'tags':{'name':'Local IT Office','office':'it'}},
                {'type':'node','id':3,'lat':16,'lon':120.9,'tags':{'name':'Outside boundary','shop':'computer'}},
            ]})
        if self.path.startswith('/rest/v1/leads'):
            rows=json.loads(raw)
            if 'location_name' in rows[0]:return self.respond({'message':'column leads.location_name does not exist','code':'42703'},400)
            counts['legacy_saves']+=len(rows)
            for index,row in enumerate(rows):
                if row['place_id'] in saved and 'resolution=ignore-duplicates' in self.headers.get('Prefer',''):continue
                saved[row['place_id']]={**row,'id':f'fixture-{index}','created_at':'2026-12-26T00:00:00Z'}
            return self.respond(list(saved.values()))
        self.respond({'error':'Unexpected endpoint'},500)
server=ThreadingHTTPServer(('127.0.0.1',0),Backend)
threading.Thread(target=server.serve_forever,daemon=True).start()
upstream=f'http://127.0.0.1:{server.server_port}'
env={**os.environ,'NEXT_PUBLIC_SUPABASE_URL':upstream,'NEXT_PUBLIC_SUPABASE_ANON_KEY':'fixture-anon','SUPABASE_SERVICE_ROLE_KEY':'fixture-service','NOMINATIM_SEARCH_URL':upstream+'/nominatim','OVERPASS_URL':upstream+'/overpass'}
log=tempfile.TemporaryFile();base='http://127.0.0.1:4187'
process=subprocess.Popen(['node','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','4187'],env=env,stdout=log,stderr=log,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
try:
    for _ in range(100):
        try:urllib.request.urlopen(base,timeout=1);break
        except Exception:time.sleep(.2)
    with sync_playwright() as pw:
        browser=pw.chromium.launch();context=browser.new_context();api=context.request
        body={'province':'Bulacan','city':'Baliuag City','businessType':'technology'}
        response=api.post(base+'/api/discover',data=body)
        assert response.status==200,response.text()
        data=response.json();assert len(data['leads'])==2 and data['location']=='Baliwag, Bulacan, Philippines'
        preserved=next(x for x in data['leads'] if x['place_id']=='osm_node_1')
        assert preserved['email']=='owner@localbusiness.ph' and preserved['outreached'] is True,'Rediscovery must preserve reviewed contacts and outreach status'
        assert counts['legacy_saves']==2
        bad=api.post(base+'/api/discover',data={'searchQuery':'Makati','businessType':'technology'})
        assert bad.status==500 and 'No location matched' in bad.json()['error']
        assert counts['overpass']==1,'Do not search around the bank'
        incomplete=api.post(base+'/api/discover',data={**body,'businessType':'salons'})
        assert incomplete.status==503,'A partial provider failure must not be reported as no businesses'
        for width in (1440,390):
            page=context.new_page();page.set_viewport_size({'width':width,'height':950});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(base)
            page.get_by_role('combobox',name='City / municipality',exact=True).select_option('Baliuag City')
            page.get_by_role('combobox',name='Business type',exact=True).select_option('technology')
            page.get_by_role('button',name='Search',exact=True).click()
            expect(page.get_by_text('Local Technology Shop',exact=True)).to_be_visible()
            expect(page.get_by_text('Searched: Baliwag',exact=False)).to_be_visible()
            assert page.get_by_text('Outside boundary',exact=True).count()==0
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            assert not errors,errors
            Path('artifacts').mkdir(exist_ok=True);page.screenshot(path=f'artifacts/livefix-{width}.png',full_page=True)
            page.close()
        browser.close()
    print('PASS: exact Baliuag/Baliwag city alias, bank rejection, polygon containment, legacy database writes, partial provider failure, and desktop/mobile search.')
except Exception:
    log.seek(0);print(log.read().decode(errors='replace')[-5000:]);raise
finally:
    process.terminate()
    try:process.wait(timeout=10)
    except subprocess.TimeoutExpired:process.kill();process.wait()
    server.shutdown();log.close()
