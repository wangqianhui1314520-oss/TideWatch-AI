"""Chrome smoke test. The user data folder and production port are never used."""
from pathlib import Path
import os, http.client, socket, subprocess, tempfile, time, sys
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[1]
out=root/'docs'
with tempfile.TemporaryDirectory(prefix='tide-browser-') as folder:
    work=Path(folder)
    media=work/'混合测试 · 开放街区.webm'
    subprocess.run([str(root/'bin/ffmpeg.exe'),'-hide_banner','-loglevel','error','-i',str(root/'samples/walk.mp4'),'-t','5','-vf','scale=800:450,fps=15','-an','-c:v','libvpx-vp9','-threads','3','-deadline','realtime','-cpu-used','8',str(media)],check=True)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    url=f'http://127.0.0.1:{port}'
    srv=subprocess.Popen([str(root/'runtime/python.exe' if (root/'runtime/python.exe').exists() else Path(sys.executable)),'-s','-B','-X','utf8','server.py'],cwd=root,env=dict(os.environ,TIDE_DATA=str(work/'data'),TIDE_PORT=str(port)),creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        for i in range(120):
            try:
                c=http.client.HTTPConnection('127.0.0.1',port,timeout=6)
                c.request('GET','/api/health')
                if c.getresponse().status==200:break
            except OSError:time.sleep(.1)
        with sync_playwright() as p:
            b=p.chromium.launch(channel='chrome')
            tab=b.new_page(viewport={'width':1440,'height':960})
            errors=[]
            tab.on('request',lambda r:errors.append('External request: '+r.url) if r.url.startswith(('http:','https:')) and not r.url.startswith(url+'/') else None)
            tab.on('pageerror',lambda e:errors.append(str(e)))
            tab.on('console',lambda msg:print(msg.text[:150]) if msg.type=='error' else None)
            tab.on('response',lambda r:print('HTTP',r.status,r.url) if r.status>=400 else None)
            tab.set_default_timeout(15000)
            def act(a):tab.locator('[data-act='+a+']:visible').first.click()
            def snap(file):
                tab.wait_for_timeout(180)
                tab.screenshot(path=out/(file+'.png'),animations='disabled',full_page=True)
            try:
                tab.goto(url,wait_until='networkidle')
                act('import')
                tab.locator('#file').set_input_files(str(media))
                expect(tab.locator('#budgetBox')).to_be_visible()
                detector=tab.locator('#detector')
                expect(detector).to_have_value('s')
                variant='m' if tab.request.get(url+'/api/health').json()['detectorM'] else 's'
                detector.select_option(variant)
                snap('video-input')
                with tab.expect_request(lambda r:r.url.startswith(url+'/api/analyze?')) as req:
                    act('run')
                assert 'detector='+variant in req.value.url
                tab.locator('.progress-view').wait_for(state='visible',timeout=30000)
                snap('video-working')
                expect(tab.locator('#name')).to_contain_text('混合测试',timeout=60000)
                tab.wait_for_timeout(800)
                assert tab.evaluate('document.querySelector("#video").currentTime>0.4 && !document.querySelector("#video").paused')
                print('OK webm upload, dual inference, autoplay and sync')
                act('play')
                before=tab.locator('#bars button').count()
                tab.locator('#scrub').evaluate("el=>{el.value='1.73';el.dispatchEvent(new Event('input',{bubbles:true}))}")
                tab.wait_for_timeout(800)
                assert tab.evaluate("Math.abs(document.getElementById('video').currentTime-1.73)<0.1")
                tab.locator('#pin').click()
                expect(tab.locator('#bars button')).to_have_count(before+1)
                expect(tab.locator('#media-info')).to_be_visible()
                tab.locator('[data-view=boxes]').click()
                expect(tab.locator('#media-info')).to_contain_text('YOLOX-'+variant.upper())
                tab.locator('#inspect-launch').click()
                expect(tab.locator('#inspect-count')).to_contain_text(str(before+1)+' 个采样点')
                tab.locator('#inspect-launch').click()
                print('OK continuous seek 1.73s and new evidence point',before,'->',before+1)
                tab.locator('[data-view=zones]').click()
                act('peak')
                tab.wait_for_timeout(3400)
                snap('video-result')
                act('history')
                tab.locator('.logitem').first.click()
                expect(tab.locator('#name')).to_contain_text('混合测试')
                act('play')
                tab.wait_for_timeout(800)
                assert tab.evaluate('document.querySelector("#video").currentTime>0.1 && !document.querySelector("#video").paused')
                act('play')
                tab.set_viewport_size({'width':390,'height':810})
                tab.wait_for_timeout(180)
                assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth')
                print('OK history replay, responsive width')
                tab.set_viewport_size({'width':1440,'height':960})
                act('history')
                tab.locator('[data-delete]').first.click()
                act('deleteNow')
                expect(tab.locator('#name')).to_contain_text('黎黄陂')
                expect(tab.locator('#modalTitle')).to_have_text('分析记录')
                act('close')
                print('OK removal')
                act('import')
                tab.locator('#file').set_input_files(str(media))
                expect(tab.locator('#detector')).to_have_value('s')
                act('run')
                tab.locator('.progress-view').wait_for(state='visible',timeout=30000)
                act('abort')
                expect(tab.locator('#notice')).to_contain_text('取消')
                for _ in range(35):
                    if not list((work/'data').iterdir()):break
                    time.sleep(.25)
                assert not list((work/'data').iterdir()),list((work/'data').rglob('*'))
                print('OK cancel cleaned staging')
                assert not errors,errors
            except Exception:
                print(errors,tab.locator('body').inner_text()[-850:])
                snap('debug-video')
                raise
            finally:
                b.close()
    finally:
        srv.terminate()
        srv.wait(10)
