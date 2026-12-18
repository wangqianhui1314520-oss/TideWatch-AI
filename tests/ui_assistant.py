"""End-to-end assistant tests using a synthetic microphone. Use --live to try one cloud question."""
from pathlib import Path
import sys, os, socket, subprocess, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
runner=[str(root/'runtime/python.exe' if (root/'runtime/python.exe').exists() else Path(sys.executable)),'-B','-s','-X','utf8']
live='--live' in sys.argv
with tempfile.TemporaryDirectory(prefix='tide-assistant-') as temp:
    temp=Path(temp)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    url=f'http://127.0.0.1:{port}'
    env=dict(os.environ,TIDE_PORT=str(port),TIDE_DATA=str(temp/'records'),TIDE_OFFLINE='0' if live else '1')
    # Use the Windows voice only as test input; no hardware or microphone access.
    speech=temp/'test.wav'
    subprocess.run(runner+['-c',"from assistant_api import synthesize;import sys;open(sys.argv[1],'wb').write(synthesize('请打开热力图'))",str(speech)],cwd=root,check=True,env=env)
    server=subprocess.Popen(runner+['server.py'],cwd=root,env=env,creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        for _ in range(120):
            try:
                with urllib.request.urlopen(url+'/api/health',timeout=6) as r:
                    if r.status==200:break
            except OSError: time.sleep(.15)
        with sync_playwright() as p:
            b=p.chromium.launch(channel='chrome',args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+str(speech)])
            page=b.new_page(viewport={'width':1440,'height':960})
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.set_default_timeout(20000)
            find=page.locator
            def test_width(w):
                page.set_viewport_size({'width':w,'height':900})
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),w
            def ask(q):
                find('#ai-input').fill(q)
                find('#ai-input').press('Enter')
            def snap(name):
                page.screenshot(path=root/'docs'/(name+'.png'),animations='disabled',full_page=True)
            try:
                page.goto(url+'/?sample=walk&assistant=1',wait_until='networkidle')
                expect(find('#ai-mic')).to_be_enabled()
                expect(find('#ai-mic')).to_have_attribute('title','本地语音识别 · 点击说话，再点结束')
                expect(find('#assistant')).to_be_visible()
                expect(find('#ai-mode')).to_contain_text('DeepSeek' if live else '本地')
                find('[data-prompt="首次触线"]').click()
                expect(find('#ai-log')).to_contain_text('9.6s')
                expect(find('#ai-log')).to_contain_text('111 人')
                expect(find('#bars button.at')).to_have_attribute('data-frame','14')
                if live:
                    snap('assistant')
                    with page.expect_response(lambda r:r.url.endswith('/api/assistant/chat'),timeout=30000) as check:
                        ask('请简短说明热力图能表示每平方米的人数吗？')
                    resp=check.value
                    assert resp.status==200,resp.status
                    data=resp.json()
                    assert data['model']=='deepseek-flash' and data['intent']=='other',data['intent']
                    expect(find('.ai-response').last).to_contain_text(data['answer'][:8])
                    print('LIVE chat',resp.status,data['model'],data['intent'],len(data['answer']),'chars')
                    print('AI:',data['answer'][:160])
                    find('#ai-mode').click()
                    expect(find('#ai-mode')).to_contain_text('本地指令')
                ask('看一下之前的情况')
                expect(find('#bars button.at')).to_have_attribute('data-frame','13')
                find('[data-prompt="定位峰值"]').click()
                expect(find('#ai-log')).to_contain_text('395 人')
                expect(find('#bars button.at')).to_have_attribute('data-frame','24')
                find('.ai-links button').first.click()
                expect(find('#bars button.at')).to_have_attribute('data-frame','14')
                print('PASS timed evidence: 9.6s -> previous -> peak -> first')
                find('#ai-audio').click()
                expect(find('#ai-audio')).to_have_attribute('aria-pressed','true')
                find('#ai-audio').click()
                expect(find('#ai-audio')).to_have_attribute('aria-pressed','false')
                find('#ai-mic').click()
                expect(find('#assistant')).to_have_attribute('data-state','recording')
                page.wait_for_timeout(2400)
                with page.expect_response(lambda r:r.url.endswith('/api/assistant/listen')) as check:
                    find('#ai-mic').click()
                r=check.value
                assert r.status==200,r.status
                print('SPEECH',r.json()['text'])
                expect(find('[data-view="heat"]')).to_have_class('active')
                print('PASS microphone -> PCM -> local ASR -> heatmap')
                find('[data-prompt="生成报告"]').click()
                expect(find('#report')).to_contain_text('客流简报')
                expect(find('#report')).to_contain_text('395 人')
                find('[data-act=close]').click()
                find('#estimator').click()
                find('[data-model=box]').click()
                expect(find('.ai-welcome')).to_be_visible()
                expect(find('#ai-log')).not_to_contain_text('395 人')
                for w in [1920,1366,1220,1151,1100,980,941,900,765,746,720,390,350,320]:
                    test_width(w)
                find('#ai-close').click()
                expect(find('#panel')).to_be_visible()
                find('#ask-tide').click()
                expect(find('#assistant')).to_be_visible()
                assert not errors,errors
                print('PASS report preview, model reset, voice toggle, mobile + desktop widths, no page errors')
                if '--legacy' in sys.argv:
                    subprocess.run([sys.executable,'-X','utf8','tests/ui.py'],env=env,cwd=root,check=True)
            except Exception:
                print(errors,find('#assistant').inner_text()[:600])
                snap('failed-ui')
                raise
            finally:
                b.close()
    finally:
        server.terminate()
        server.wait(timeout=15)
