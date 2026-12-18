"""Rebuild the two bundled sample results by inference; no fixture counts."""
import json, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from analysis_core import ROOT, compute, read_photo, video_frames
s=ROOT/'samples'
for key in ('street','walk'):
    if sys.argv[1:] and key not in sys.argv[1:]:
        continue
    if key=='street':
        task=compute([(1,read_photo(s/'street.png'),0,None,0)],None,'黎黄陂路 · 街角广场','photo',key,'AI 合成样例','box')
    else:
        task=compute(video_frames(s/'walk.mp4'),None,'东京涩谷 · 过街人流','video',key,'历史影像样例','density')
    for data in task:
        if 'result' in data:
            obj=data['result']
            obj['created']=0
            (s/f'{key}.json').write_text(json.dumps(obj,ensure_ascii=False,separators=(',',':')),encoding='utf8')
            print(key,len(obj['frames']),len(obj['frames'][0]['boxes']),obj['elapsed'])
        else:
            print(data,flush=True)
