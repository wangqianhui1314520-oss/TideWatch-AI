from playwright.sync_api import sync_playwright
from pathlib import Path
import os,json
Path('docs/t01').mkdir(parents=True,exist_ok=True)
base=os.environ.get('TEST_URL','http://127.0.0.1:19001')
p=sync_playwright().start()
browser=p.chromium.launch(channel="chrome",headless=True,args=['--mute-audio'])
g=browser.new_page(viewport={'width':1512,'height':888})
errs=[]
g.on('pageerror',lambda e: (print('js error',e),errs.append(str(e))))
g.on('console',lambda m:print(m.type,m.text[:200]) if m.type=='error' else None)
latencies=[]
g.goto(base+'/')
g.set_default_timeout(21000)
def ready():
    g.wait_for_selector('#loading',state='hidden')
    g.wait_for_timeout(340)
def shot(name):
    g.wait_for_timeout(330)
    print(name,g.evaluate('()=>[innerHeight,document.body.scrollHeight,innerWidth,document.body.scrollWidth]'))
    g.screenshot(path=str(Path('docs/t01')/(name+'.png')),full_page=True)
ready()
def txt(i):return g.locator('#'+i).inner_text()
def click(i):g.click('#'+i)
def step(x,y):
    rec=g.locator('#overlay').bounding_box()
    g.mouse.click(rec['x']+x*rec['width'],rec['y']+y*rec['height'])
assert int(txt('total'))>60
shot('01-heat')
click('edit')
click('redraw')
for point in [(.12,.4),(.2,.27),(.55,.38),(.60,.58),(.35,.68),(.13,.54)]:step(*point)
click('closePoly')
g.fill('#regionName','街角入口')
g.fill('#area','40')
shot('02-zones')
click('save')
assert '街角入口' in txt('zoneList')
click('threshold')
g.fill('#density1','1.6')
g.click('#limform .primary')
assert g.locator('#limits').is_visible()
g.fill('#density1','0.4');g.fill('#density2','0.8');g.fill('#density3','1.2')
g.wait_for_selector('#snack',state='hidden')
shot('03-threshold')
g.click('#limform .primary')
assert '0.4' in txt('bands')
click('threshold');click('defaults');g.click('#limform .primary')
click('seq')
ready()
print('Sequence',txt('index'),txt('total'),txt('in'),txt('out'),txt('estimate'))
assert [txt(i) for i in ('total','in','out')]==['6','5','1']
assert '8 人' in txt('estimate')
shot('04-forecast')

click('hardware')
assert '橙灯' in txt('lampTip')
click('lightOff')
assert '灯灭' in txt('lampTip')
click('lightOff')
g.keyboard.press('Escape')
click('edit');g.click('[data-key=gate]');click('flip');click('save')
assert [txt(i) for i in ('in','out')]==['1','5']
click('prev')
assert txt('index')=='07 / 08'
g.locator('#file').set_input_files([str(Path('public/samples')/('seq0'+i+'.jpg')) for i in '321'])
g.fill('#place','巴公房子 · 换图测试');g.fill('#square','12')
g.check('#allowed')
click('begin');ready()
assert 'seq03.jpg' in txt('filename') and txt('total')=='6'
print('Local upload',txt('title'),txt('filename'),txt('total'))
click('edit');g.click('[data-key=gate]');click('redrawGate')
step(.06,.65);step(.94,.65);click('save')
assert txt('in')=='2' and txt('out')=='0'
shot('05-local')
with g.expect_download() as ev:click('saveProof')
assert ev.value.path().stat().st_size>10000
g.set_viewport_size({'width':1366,'height':768})
g.set_viewport_size({'width':390,'height':844})
g.set_viewport_size({'width':1512,'height':888})
g.locator('#file').set_input_files({'name':'bad.png','mimeType':'image/png','buffer':b'not a picture'})
g.check('#allowed');click('begin');ready()
print('Invalid image:',txt('snack'))
assert 'seq03.jpg' in txt('filename')
click('clear');ready()
assert txt('in')=='—' and 'street' in txt('filename')
print('UI PASS: local uploads, reverse gate, polygon, thresholds, lamp preview, clear. Errors:',errs)
assert not errs
assert not errs
from http.server import BaseHTTPRequestHandler,HTTPServer
from threading import Thread
class Parent(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type','text/html')
        self.end_headers()
        self.wfile.write(('<script>window.onmessage=e=>window.eventData=e.data</script><iframe width=1400 height=800 src="'+base+'/"></iframe>').encode())
h=HTTPServer(('127.0.0.1',19000),Parent)
Thread(target=h.serve_forever,daemon=True).start()
g.goto('http://127.0.0.1:19000/fixture')
frame=g.frame_locator('iframe')
frame.locator('#zoneList button').first.wait_for(state='visible')
frame.locator('#loading').wait_for(state='hidden')
g.wait_for_timeout(400)
frame.locator('#sendReview').click()
g.wait_for_function("window.eventData?.module==='01' && eventData.image.startsWith('data:image/jpeg;')")
print('PASS iframe handoff',g.evaluate('eventData.note'))
h.shutdown();h.server_close()
for path in sorted(Path('public/samples').glob('*')):
    payload=g.request.post(base+'/api/vision',headers={'X-Sentinel':'1','X-Precision':'fast'},data=path.read_bytes()).json()
    latencies.append(dict(name=path.name,ms=payload['ms'],count=len(payload['boxes'])))
Path('docs/timings.json').write_text(json.dumps({'fast_backend_ms':latencies},indent=2),'utf8')
print('ms',latencies)
assert not errs
browser.close();p.stop()
