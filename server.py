"""Sentinel 01: still-image endpoint only. No remote inference."""
import json, os, sys, re, threading, webbrowser, sqlite3, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from pathlib import Path

BASE = Path(__file__).resolve().parent
PUBLIC = BASE / "public"
PORT = int(os.environ.get("SENTINEL_PORT","19001"))
HOSTS = {f"{h}:{PORT}" for h in ("localhost","127.0.0.1")}
URL = f"http://127.0.0.1:{PORT}/"
MIME = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
        '.woff2':'font/woff2','.svg':'image/svg+xml','.txt':'text/plain'}
MIME.update({'.jpg':'image/jpeg','.png':'image/png'})
vision_slot = threading.BoundedSemaphore(1)
from vision import analyze as infer_still, status
limit=threading.BoundedSemaphore(5)

DB_PATH = BASE / "local" / "reviews.db"
def _db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(str(DB_PATH), timeout=5)
    c.execute("CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY AUTOINCREMENT, saved_at TEXT, zone TEXT, value INTEGER, level INTEGER, total INTEGER, source TEXT)")
    return c
def save_review(body):
    if not isinstance(body, dict): raise ValueError("bad")
    zone = str(body.get("zone") or "")[:60]; source = str(body.get("source") or "")[:20]
    value = int(body.get("value") or 0); level = int(body.get("level") or 0); total = int(body.get("total") or 0)
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with _db() as c:
        c.execute("INSERT INTO reviews(saved_at,zone,value,level,total,source) VALUES(?,?,?,?,?,?)", (now, zone, value, level, total, source))
        count = c.execute("SELECT count(*) FROM reviews").fetchone()[0]
    return {"ok": True, "total": count, "saved_at": now}
def list_reviews():
    with _db() as c:
        count = c.execute("SELECT count(*) FROM reviews").fetchone()[0]
        rows = c.execute("SELECT id,saved_at,zone,value,level,total,source FROM reviews ORDER BY id DESC LIMIT 10").fetchall()
    return {"total": count, "recent": [dict(zip(("id","saved_at","zone","value","level","total","source"), r)) for r in rows]}
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def _headers(self,mime,code,length=None):
        self.send_response(code)
        if length is None:
            self.close_connection=True
            self.send_header('Connection','close')
        else:
            self.send_header('Content-Length',str(length))
        for k,v in [('Content-Type',mime),('Cache-Control','no-store'),
                    ('Cross-Origin-Resource-Policy','same-origin'),
                    ('X-Content-Type-Options','nosniff'),('Referrer-Policy','no-referrer'),
                    ('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' blob: data:; frame-ancestors http://127.0.0.1:19000; base-uri 'none'")]:
            self.send_header(k,v)
        self.end_headers()
    def send(self,body,mime="application/json; charset=utf-8",code=200):
        if not isinstance(body,bytes):body=json.dumps(body,ensure_ascii=False).encode()
        self._headers(mime,code,len(body))
        try:self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
    def denied(self):
        host=self.headers.get('Host','')
        return host not in HOSTS or self.headers.get('Origin',f'http://{host}')!=f'http://{host}' or self.headers.get('Sec-Fetch-Site','none')=='cross-site'
    def do_GET(self):
        if self.denied():return self.send({},code=403)
        path=urlsplit(self.path).path
        if path=='/api/status':return self.send(status())
        if path=='/api/ping':return self.send({'name':'Sentinel'})
        if path=='/api/reviews':
            try:return self.send(list_reviews())
            except Exception:return self.send({'error':'复核数据库不可用'},code=503)
        if path=='/':path='/crowd.html'
        if not re.fullmatch(r'/(?:vendor/)?[\w.-]+|/samples/(?:street\.png|seq\d\d\.jpg)',path):return self.send({},code=404)
        file=PUBLIC / path[1:]
        if file.suffix not in MIME or not file.is_file() or not file.resolve().is_relative_to(PUBLIC):return self.send({},code=404)
        self.send(file.read_bytes(),MIME[file.suffix])
    def do_POST(self):
        if self.denied() or self.headers.get('X-Sentinel')!='1':return self.send({},code=403)
        if not limit.acquire(False):return self.send({'error':'服务繁忙'},code=429)
        try:
            self.connection.settimeout(12)
            size=int(self.headers.get('Content-Length','0'))
            if self.path=='/api/reviews':
                if not 0<size<=4096:return self.send({'error':'请求过大'},code=413)
                return self.send(save_review(json.loads(self.rfile.read(size).decode('utf-8'))))
            if self.path=='/api/vision':
                if not 0<size<=20*1024*1024:
                    return self.send({'error':'每张图片须在 20 MB 以内。'},code=413)
                if not vision_slot.acquire(timeout=8):
                    return self.send({'error':'正在处理其他图片，请稍后重试。'},code=429)
                try:
                    return self.send(infer_still(self.rfile.read(size),precise=self.headers.get('X-Precision')=='tile'))
                except ValueError as exc:
                    return self.send({'error':str(exc)[:90]},code=400)
                except Exception:
                    return self.send({'error':'未能运行检测，请检查本地权重和视觉运行库。'},code=503)
                finally:vision_slot.release()
            self.send({},code=404)
        except (ValueError,KeyError,TypeError,AttributeError):self.send({'error':'请求数据无效'},code=400)
        except Exception as e:
            print('Service issue:',type(e).__name__,flush=True)
            self.send({'error':'服务暂时不可用，请重试。'},code=503)
        finally:limit.release()

if __name__=='__main__':
    launch='--open' in sys.argv
    home=URL
    if not status()['ready']:
        sys.exit("缺少本机 YOLOX-S 权重或校验失败，请重新解压完整离线包。")
    try: web=ThreadingHTTPServer(('127.0.0.1',PORT),Handler)
    except OSError:
        import urllib.request
        if launch and json.load(urllib.request.urlopen(URL+'api/ping',timeout=2)).get('name')=='Sentinel':
            webbrowser.open(home);sys.exit(0)
        raise
    print("Sentinel | "+home+" | Ctrl+C to stop",flush=True)
    if launch:threading.Timer(.5,webbrowser.open,args=(home,)).start()
    try:web.serve_forever()
    except KeyboardInterrupt:pass
    finally:web.server_close()
