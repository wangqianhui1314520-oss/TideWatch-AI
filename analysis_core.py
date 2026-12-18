"""Offline two-estimator analysis. No identification or trajectory retention."""
from pathlib import Path
import time

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

import detector
import density

ROOT = Path(__file__).resolve().parent
cv2.setNumThreads(2)


def read_photo(source):
    try:
        with Image.open(source, formats=['PNG', 'JPEG', 'WEBP', 'BMP']) as im:
            if im.width * im.height > 28_000_000 or min(im.size) < 48:
                raise ValueError("请使用短边至少 48 像素、总像素不超过 2800 万的图片。")
            im = ImageOps.exif_transpose(im)
            im.thumbnail((2400, 2400), Image.Resampling.LANCZOS)
            return cv2.cvtColor(np.array(im.convert('RGB')), cv2.COLOR_RGB2BGR)
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ValueError("图片解码失败，请使用有效的 JPG、PNG、WebP 或 BMP。") from exc


def motion(img, later, seconds, boxes):
    """Small-interval flow sampled inside detection boxes. Pixels only, not physical speeds."""
    if later is None or seconds <= 0 or len(boxes) < 4:
        return None
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    end = cv2.cvtColor(later, cv2.COLOR_BGR2GRAY)
    start = np.float32([[(b[0]+b[2])*w/2, (b[1]+b[3])*h/2] for b in boxes])
    dst, ok, err = cv2.calcOpticalFlowPyrLK(gray, end, start, None, winSize=(21, 21), maxLevel=2)
    back, good, _ = cv2.calcOpticalFlowPyrLK(end, gray, dst, None, winSize=(21, 21), maxLevel=2)
    keep = (ok.ravel()==1) & (good.ravel()==1) & (err.ravel()<28) & (np.linalg.norm(start-back,axis=1)<1.8)
    d = (dst-start)[keep]
    if len(d)<4:
        return None
    mag = np.linalg.norm(d,axis=1)
    moving = d[mag>1.8]
    spread = None
    if len(moving)>=4:
        spread = round(float(1 - np.linalg.norm((moving / np.linalg.norm(moving, axis=1)[:,None]).mean(axis=0))), 2)
    return {"speed":round(float(np.median(mag)/w*100/seconds),2),"spread":spread, "n":len(d)}


def analyze_frame(img, timestamp, later=None, lag=0, *, variant="s"):
    h, w = img.shape[:2]
    b = detector.detect(img, precise=True, variant=variant)
    d = density.estimate(img)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    quality = ""
    if gray.std()<8 or gray.mean()<20 or gray.mean()>242:
        quality = "画面对比度或曝光异常"
    elif cv2.Laplacian(cv2.resize(gray,(512,288)), cv2.CV_64F).var()<12:
        quality = "画面可能模糊"
    return {
        "t":round(timestamp,3), "w":w, "h":h, "q":quality,
        "boxes":[[round(float(x),5) for x in row] for row in b],
        "grid":[[round(float(x),6) for x in row] for row in d],
        "flow":motion(img,later,lag,b),
    }


def video_frames(path, max_samples=30, at=None):
    """Sample the normalized, constant-rate preview, including first and last frame."""
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    try:
        fps, n = cap.get(cv2.CAP_PROP_FPS), int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        w,h = cap.get(cv2.CAP_PROP_FRAME_WIDTH), cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
        if not cap.isOpened() or not 0 < fps <= 240 or n<1 or min(w,h)<2:
            raise ValueError("未读到有效画面，请检查视频轨或重新导出文件。")
        count = min(n,max_samples,max(2,int(np.ceil(n/fps*1.5))))
        if at is not None:
            picks=[min(n-1,max(0,int(round(at*fps))))]
            count=1
        else:
            picks = np.linspace(0,n-1,count).round().astype(int)
        lag = min(max(round(fps*0.15),1),max(1,n//count-1))
        def small(im):
            r = min(1,1280/max(im.shape[:2]))
            return cv2.resize(im,None,fx=r,fy=r,interpolation=cv2.INTER_AREA) if r<1 else im
        pos = 0
        for idx in picks:
            if idx<pos or idx-pos>45:
                cap.set(cv2.CAP_PROP_POS_FRAMES,float(idx))
            else:
                for _ in range(idx-pos):
                    cap.grab()
            ok,img=cap.read()
            if not ok:
                raise ValueError("发现无法解码的帧，请检查视频是否完整。")
            pos=int(idx)+1
            later=None
            if idx+lag < n and fps >= 2:
                for _ in range(lag-1):
                    cap.grab()
                ok,next_img=cap.read()
                if ok:
                    later=small(next_img)
                pos+=lag
            yield count,small(img),float(idx/fps),later,float(lag/fps)
    finally:
        cap.release()


def compute(items, folder, name, kind, key, source, mode, *, variant="s"):
    tic=time.perf_counter()
    frames=[]
    previous=None
    reused=0
    for index,(count,img,t,later,lag) in enumerate(items):
        yield {"stage":"分析中","index":index+1,"total":count}
        # Exact repeats only. Preserve timestamps, image files and per-frame motion.
        if previous is not None and np.array_equal(img, previous):
            f={k:frames[-1][k] for k in ("w","h","q","boxes","grid")}
            f.update(t=round(t,3), flow=motion(img,later,lag,f["boxes"]))
            reused+=1
        else:
            f=analyze_frame(img,t,later,lag,variant=variant)
        previous=img
        if kind=='series' and frames and (f['w'],f['h'])!=(frames[0]['w'],frames[0]['h']):
            raise ValueError("时序图组需同机位、相同尺寸，请检查图片。")
        if folder:
            ok,encoded=cv2.imencode('.jpg',img,[cv2.IMWRITE_JPEG_QUALITY,92])
            if not ok:
                raise RuntimeError('画面存储失败')
            (folder/f'{index}.jpg').write_bytes(encoded.tobytes())
            f['src']=f'/frames/{key}/{index}.jpg'
        else:
            f["src"]="/samples/street.png" if key=="street" else f"/samples/walk-{index}.jpg"
            if key=='walk':
                (ROOT/'samples'/f'walk-{index}.jpg').write_bytes(
                    cv2.imencode('.jpg',img,[cv2.IMWRITE_JPEG_QUALITY,91])[1].tobytes())
        frames.append(f)
        if folder and kind=='video':
            yield {'stage':'已分析','preview':f['src'],'index':index+1,'total':count,
                   't':f['t'],'boxes':f['boxes'],'estimated':round(sum(map(sum,f['grid'])))}
    if not frames:
        raise ValueError("没有可分析的画面。")
    yield {'result':dict(key=key,name=name,kind=kind,source=source,mode=mode,frames=frames,
                         detector=variant,reusedFrames=reused,
                         created=int(time.time()*1000),elapsed=round(time.perf_counter()-tic,2))}
