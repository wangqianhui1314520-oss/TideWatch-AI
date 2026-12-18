"""Local-only analysis service and bundled app launcher."""
from __future__ import annotations
import json, logging, os, re, secrets, shutil, sys, tempfile, threading, time, webbrowser
from pathlib import Path

import uvicorn
import math
import cv2
import video_codec
from analysis_core import analyze_frame
from starlette.concurrency import run_in_threadpool
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import FileResponse, StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.datastructures import UploadFile

from analysis_core import ROOT, compute, video_frames, read_photo, detector, density

import mimetypes
mimetypes.add_type('text/javascript','.mjs')
mimetypes.add_type('image/svg+xml','.svg')
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware,allowed_hosts=['127.0.0.1','localhost'])
PORT = int(os.getenv("TIDE_PORT","18191"))
DATA = Path(os.environ.get("TIDE_DATA", ROOT/'data')).resolve()
SAMPLES = ROOT/'samples'
MAXIMUM = 120*1024*1024
SLOTS = threading.Semaphore(1)
app.mount('/web',StaticFiles(directory=ROOT/'web'))
app.mount('/samples',StaticFiles(directory=SAMPLES))

@app.middleware("http")
async def local_only(request:Request, call_next):
    if request.method!='GET':
        origin = request.headers.get('origin')
        if (origin and origin!=f"http://{request.headers['host']}") or request.headers.get('x-tide-local')!='1':
            return JSONResponse({"detail":"仅接受本地工作台请求"},403)
        if not request.headers.get('content-length','0').isdigit():
            return JSONResponse({"detail":"无效文件长度。"},400)
    res=await call_next(request)
    res.headers["X-Content-Type-Options"]="nosniff"
    res.headers["Content-Security-Policy"]="default-src 'self'; connect-src 'self'; form-action 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'"
    res.headers["Permissions-Policy"]="microphone=(), camera=(), geolocation=()"
    res.headers["Cache-Control"]="no-cache" if request.url.path.startswith(('/web/','/samples/')) else "no-store"
    return res

@app.get('/')
def index():
    return FileResponse(ROOT/'web'/'index.html')

@app.get('/api/health')
def health():
    return dict(app="tide-watch",version="3.0",offline=True,detector=detector.ready(),
                detectorM=detector.available("m"),density=density.ready())

def record_path(key):
    if key in ['street','walk']:
        return SAMPLES/(key+'.json')
    if not re.fullmatch(r'[0-9a-f]{24}',key):
        raise HTTPException(404,'找不到记录。')
    return DATA/key/'result.json'

@app.get('/api/history')
def history():
    result=[]
    for p in DATA.glob('*/summary.json'):
        try:
            result.append(json.loads(p.read_text(encoding='utf-8')))
        except (OSError,ValueError):
            continue
    return sorted(result,key=lambda x:-x['created'])

@app.get('/api/results/{key}')
def get_record(key:str):
    path=record_path(key)
    if not path.is_file():
        raise HTTPException(404,"记录已删除或不存在。")
    return FileResponse(path,media_type="application/json")

@app.get('/frames/{key}/{i}.jpg')
def get_frame(key:str,i:int):
    path=record_path(key).parent/f'{i}.jpg'
    if not path.exists():
        staged=DATA/('.staging-'+key)/'ready'/f'{i}.jpg'
        if staged.is_file(): path=staged
    if key in ['street','walk'] or not path.is_file():
        raise HTTPException(404,'找不到抽帧图。')
    return FileResponse(path)

@app.delete('/api/results/{key}')
def delete_record(key:str):
    path=record_path(key)
    if key in ['street','walk'] or not path.is_file() or path.parent.resolve().parent!=DATA:
        raise HTTPException(404,'此记录无法删除。')
    shutil.rmtree(path.parent)
    return dict(ok=True)

def line(data):
    return json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n'

def write_record(out,doc):
    meta={k:v for k,v in doc.items() if k!='frames'}
    meta['thumb']=doc['frames'][0]['src']
    meta['n']=len(doc['frames'])
    for title,content in [('result',doc),('summary',meta)]:
        tmp=out/(title+'.tmp')
        tmp.write_text(line(content),encoding='utf8')
        tmp.replace(out/(title+'.json'))


def choose_mode(frames):
    """Pick once per clip. Never turn an empty scene into a crowd on density alone."""
    import statistics
    usable=[f for f in frames if not f['q']]
    if not usable:
        return 'box'
    num=statistics.median(len(f['boxes']) for f in usable)
    estimate=statistics.median(sum(map(sum,f['grid'])) for f in usable)
    return 'density' if num>=8 and estimate>=max(45,1.8*num) else 'box'


@app.get('/videos/{key}/preview.mp4')
def preview(key:str):
    src=record_path(key).parent/'preview.mp4'
    if key in ('street','walk') or not src.is_file():
        raise HTTPException(404,'视频记录不存在。')
    return FileResponse(src,media_type='video/mp4')


@app.post('/api/results/{key}/sample')
def extra_sample(key:str,at:float):
    """A paused time can be analyzed exactly even on very long imported clips."""
    path=record_path(key)
    src=path.parent/'preview.mp4'
    if key in ('street','walk') or not path.is_file() or not src.is_file():
        raise HTTPException(404,'请先导入视频。')
    if not math.isfinite(at) or at<0:
        raise HTTPException(400,'采样时间无效。')
    if not SLOTS.acquire(blocking=False):
        raise HTTPException(409,'正在处理其他素材，请稍后重试。')
    try:
        obj=json.loads(path.read_text(encoding='utf8'))
        if at>obj['duration']+.1:
            raise HTTPException(400,'时间超出本视频范围。')
        gen=video_frames(src,at=at)
        try:
            _,img,t,later,lag=next(gen)
        finally:
            gen.close()
        f=next((q for q in obj['frames'] if abs(q['t']-t)<.0006),None)
        if f is None:
            f=analyze_frame(img,t,later,lag,variant=obj.get("detector","s"))
            index=len(obj['frames'])
            ok,content=cv2.imencode('.jpg',img,[cv2.IMWRITE_JPEG_QUALITY,92])
            if not ok:
                raise ValueError('保存采样画面失败。')
            (path.parent/f'{index}.jpg').write_bytes(content.tobytes())
            f.update(src=f'/frames/{key}/{index}.jpg',extra=True)
            obj['frames'].append(f)
            obj['frames'].sort(key=lambda a:a['t'])
            write_record(path.parent,obj)
        return {'frame':f}
    except (ValueError,StopIteration):
        raise HTTPException(422,'该时间点解码失败，请选择相邻位置。')
    finally:
        SLOTS.release()


JOBS={}

@app.post('/api/cancel/{token}')
def cancel(token:str):
    event=JOBS.get(token)
    if event:
        event.set()
    return {'cancelled':bool(event)}


def analyze(paths,kind,key,name,interval,mode,work,meta,budget,stop,variant):
    items=None
    try:
        tic=time.perf_counter()
        out=work/'ready'
        out.mkdir()
        if kind=='video':
            src=out/'preview.mp4'
            yield line({'stage':'识别视频','codec':meta['codec'],'width':meta['width'],'height':meta['height'],'duration':meta['duration']})
            progress_stream=video_codec.transcode(paths[0],src,meta)
            try:
                for progress in progress_stream:
                    if stop.is_set():
                        yield line({'error':'已取消分析。'})
                        return
                    yield line(progress)
            finally:
                progress_stream.close()
            normalized=video_codec.probe(src)
            items=video_frames(src,budget)
        else:
            items=((len(paths),read_photo(f),i*interval,None,0) for i,f in enumerate(paths))
        for data in compute(items,out,name,kind,key,'本地导入',mode,variant=variant):
            if stop.is_set():
                yield line({'error':'已取消分析。'})
                return
            if 'result' in data:
                doc=data['result']
                if kind=='video':
                    doc.update(videoUrl=f'/videos/{key}/preview.mp4',duration=normalized['duration'],
                               fps=normalized['fps'],inputMeta=meta,autoMode=mode=='auto',
                               elapsed=round(time.perf_counter()-tic,2))
                if mode=='auto':
                    doc['mode']=choose_mode(doc['frames'])
                write_record(out,doc)
                out.rename(DATA/key)
                yield line({'key':key})
            else:
                yield line(data)
    except ValueError as e:
        yield line({"error":str(e)})
    except Exception:
        logging.exception("Analysis failed")
        yield line({"error":"分析失败，请检查模型文件、输入格式及可用磁盘空间。"})
    finally:
        if items is not None:
            items.close()


async def stream_job(iterator,work,token):
    try:
        while True:
            data=await run_in_threadpool(next,iterator,None)
            if data is None:
                break
            yield data
    finally:
        try:
            iterator.close()
            shutil.rmtree(work,ignore_errors=True)
        finally:
            JOBS.pop(token,None)
            SLOTS.release()


@app.post('/api/analyze')
async def start(request:Request):
    if not SLOTS.acquire(blocking=False):
        raise HTTPException(409,'有任务正在分析，请稍后再试。')
    work=None
    token=request.headers.get('x-tide-job','')[:64] or secrets.token_hex(16)
    stop=threading.Event()
    JOBS[token]=stop
    try:
        DATA.mkdir(parents=True,exist_ok=True)
        key=secrets.token_hex(12)
        work=DATA/('.staging-'+key)
        work.mkdir()
        length=int(request.headers.get('content-length','0'))
        free=shutil.disk_usage(DATA).free-128*1024*1024
        paths=[]
        meta=None
        # Browser uploads video bytes directly to disk. Retain multipart compatibility.
        if request.headers.get('content-type','').split(';')[0]=='application/octet-stream':
            if length>free:
                raise HTTPException(413,'磁盘剩余空间不足，请清理历史视频。')
            dest=work/'input.media'
            total=0
            with dest.open('wb') as stream:
                async for buf in request.stream():
                    if stop.is_set():
                        raise HTTPException(409,'已取消分析。')
                    total+=len(buf)
                    if total>free:
                        raise HTTPException(413,'可用空间不足，上传已停止。')
                    stream.write(buf)
            paths.append(dest)
            kind='video'
            fields=request.query_params
            title='本地视频'
        else:
            if length>free or length>shutil.disk_usage(tempfile.gettempdir()).free-64*1024*1024:
                raise HTTPException(413,'可用磁盘空间不足。')
            async with request.form(max_files=20,max_fields=8) as form:
                files=form.getlist('files')
                if not 1<=len(files)<=20 or not all(isinstance(f,UploadFile) for f in files):
                    raise HTTPException(400,"请选择 1–20 张图片或一个视频。")
                title=Path(files[0].filename or "本地素材").stem
                suffixes=[Path(f.filename or '').suffix.lower() for f in files]
                image_set=all(ext in {'.jpg','.jpeg','.png','.bmp','.webp'} for ext in suffixes)
                if not image_set and len(files)>1:
                    raise HTTPException(400,"视频只能单独上传。")
                kind=('series' if len(files)>1 else 'photo') if image_set else 'video'
                if image_set and length>MAXIMUM+128*1024:
                    raise HTTPException(413,"图片合计最多 120 MB。")
                for i,f in enumerate(files):
                    dest=work/f'input{i}.media'
                    with dest.open('wb') as stream:
                        while buf:=await f.read(1024*1024):
                            stream.write(buf)
                    paths.append(dest)
                fields={k:form.get(k) for k in ['interval','mode','name','budget','detector'] if k in form}
        name=str(fields.get('name','')).strip()[:40] or title[:40] or '本地素材'
        mode=fields.get('mode','auto' if kind=='video' else 'box')
        variant=fields.get("detector","s")
        if variant not in ("s","m"):
            raise HTTPException(400,"请选择 YOLOX-S 或 YOLOX-M。")
        if not await run_in_threadpool(detector.available,variant):
            raise HTTPException(503,"所选行人检测器缺失或校验失败，请重新准备权重。")
        if mode not in ('auto','box','density'):
            raise HTTPException(400,'未知人数估算方式。')
        try:
            interval=float(fields.get('interval',1))
            if not .1<=interval<=3600:
                raise ValueError
            budget=int(fields.get('budget',48))
            if budget not in (16,48,120):
                raise ValueError
        except (TypeError,ValueError):
            raise HTTPException(400,'请检查图片间隔和采样精度。')
        if kind=='video':
            try:
                meta=await run_in_threadpool(video_codec.probe,paths[0])
            except ValueError as e:
                raise HTTPException(400,str(e))
        iterator=analyze(paths,kind,key,name,interval,mode,work,meta,budget,stop,variant)
        return StreamingResponse(stream_job(iterator,work,token),media_type='application/x-ndjson')
    except BaseException:
        JOBS.pop(token,None)
        if work:
            shutil.rmtree(work,ignore_errors=True)
        SLOTS.release()
        raise

def launch():
    import urllib.request
    url=f'http://127.0.0.1:{PORT}'
    no_proxy=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    def is_ours():
        try:
            with no_proxy.open(url+'/api/health',timeout=6) as r:
                info=json.load(r)
                return info.get("app")=="tide-watch" and info.get("version")=="3.0" and info.get("offline") is True
        except Exception:
            return False
    if '--open' in sys.argv:
        if is_ours():
            webbrowser.open(url)
            return
        def open_ready():
            for _ in range(60):
                if is_ours():
                    webbrowser.open(url)
                    break
                time.sleep(.25)
        threading.Thread(target=open_ready,daemon=True).start()
    print(f"TideWatch | {url}",flush=True)
    uvicorn.run(app,host="127.0.0.1",port=PORT,log_level='warning',access_log=False)

if __name__=='__main__':
    launch()
