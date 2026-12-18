"""System Python + Playwright/Chrome. Run against a disposable local instance."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright, expect
base=Path(__file__).resolve().parents[1]

def check_inspector(page,url,snap):
    loc=page.locator
    page.goto(url+'/?sample=walk&inspect=1',wait_until='networkidle')
    expect(loc('#inspect')).to_be_visible()
    expect(loc('#inspect-count')).to_contain_text('30 个采样点 · DM-Count')
    expect(loc('#inspect-before')).to_be_disabled()

    def jump(event,frame):
        loc(f'#inspect [data-event="{event}"]').click()
        expect(loc('#bars button.at')).to_have_attribute('data-frame',str(frame))
        expect(loc(f'#inspect [data-event="{event}"]')).to_have_attribute('aria-pressed','true')

    jump('trend',9)
    expect(loc('#inspect-detail')).to_contain_text('趋势提醒')
    expect(loc('[data-event=trend]')).to_contain_text('3.4 秒后')
    jump('first',14)
    expect(loc('#inspect-detail')).to_contain_text('9.6 s')
    expect(loc('#inspect-detail')).to_contain_text('111 / 110 人')
    snap('inspect')
    loc('#inspect-before').click()
    expect(loc('#bars button.at')).to_have_attribute('data-frame','13')
    expect(loc('#inspect-detail')).to_contain_text('303 人')
    jump('peak',24)
    expect(loc('#inspect-detail')).to_contain_text('395 人')
    loc('#inspect [data-act=report]').click()
    expect(loc('#report')).to_contain_text('395 人')
    expect(loc('#report')).to_contain_text('9.6 秒首次触线')
    loc('[data-act=close]').click()
    loc('#inspect-zone').select_option('1')
    jump('first',18)
    expect(loc('#inspect-detail')).to_contain_text('85 / 85 人')
    jump('peak',19)
    loc('#inspect-zone').select_option('2')
    expect(loc('[data-event=first]')).to_be_disabled()
    loc('#estimator').click()
    loc('[data-model=box]').click()
    expect(loc('#inspect-zone')).to_have_value('-1')
    expect(loc('#inspect-count')).to_contain_text('YOLOX-S')
    for width in [1920,1366,1220,1151,1100,980,941,900,765,746,720,390,350,320]:
        page.set_viewport_size({'width':width,'height':900})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
    page.set_viewport_size({'width':1440,'height':900})
    loc('#estimator').click()
    loc('[data-model=density]').click()
    page.keyboard.press('Escape')
    expect(loc('#panel')).to_be_visible()
    print('PASS local evidence, event jumps, snapshot, filters, report and responsive widths.')


def check():
    with sync_playwright() as pw:
        b=pw.chromium.launch(channel='chrome')
        page=b.new_page(viewport={'width':1440,'height':900})
        page.set_default_timeout(9000)
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.on('console',lambda e: errors.append(e.text) if e.type=='error' else None)
        page.on('response',lambda r: print('HTTP',r.status,r.url) if r.status>=400 else None)
        url='http://127.0.0.1:'+os.getenv('TIDE_PORT','18191')
        page.on('request',lambda r:errors.append('External request: '+r.url) if r.url.startswith(('http:','https:')) and not r.url.startswith(url+'/') else None)
        loc=page.locator
        def act(a):
            page.locator('[data-act="'+a+'"]:visible').first.click()
        def snap(name):
            page.wait_for_timeout(350)
            page.screenshot(path=str(base/'docs'/(name+'.png')),full_page=True,animations='disabled')
        try:
            page.goto(url,wait_until='networkidle')
            health=page.request.get(url+'/api/health').json()
            assert health['version']=='3.0' and health['offline'] is True
            expect(loc('#status')).to_have_text('本地引擎就绪')
            expect(loc('#stats .stat b').first).to_have_text('117')
            expect(loc('#dial strong')).to_have_text('橙色预警')
            snap('home')
            loc('#inspect-link').click()
            expect(loc('#inspect .area-match')).to_have_count(3)
            loc('#inspect [data-scope="1"]').click()
            expect(loc('#inspect-detail')).to_contain_text('37 / 40 人')
            loc('#inspect-area').click()
            expect(loc('#modalTitle')).to_contain_text('东侧步行街')
            act('close')
            page.keyboard.press('Alt+j')
            expect(loc('#panel')).to_be_visible()
            for v in ('heat','boxes','raw','compare','zones'):
                loc('[data-view='+v+']').click()
                if v in ('heat','boxes','compare'):snap(v)
                if v=='compare':
                    loc('#wipe').focus()
                    page.keyboard.press('ArrowRight')
                    assert loc('#wipe').input_value()=='45'
                expect(loc('[data-view='+v+']')).to_have_class('active')
            loc('.tag').first.click()
            expect(loc('#modalTitle')).to_contain_text('街角')
            act('close')
            act('model')
            loc('[data-model=density]').click()
            expect(loc('#stats .stat b').first).to_have_text('151')
            act('model');loc('[data-model=box]').click()
            print('PASS image, overlays, crop, YOLOX 117 / DM-Count 151.')
            act('zones')
            snap('edit')
            loc('#zlimit').fill('55')
            act('addzone')
            c=loc('#sketch')
            m=c.bounding_box()
            for x,y in ((.12,.25),(.37,.24),(.4,.55),(.2,.56)):
                c.click(position={'x':x*m['width'],'y':y*m['height']})
            act('finish');loc('#zname').fill('自测');act('apply')
            expect(loc('.zone-card')).to_have_count(4)
            page.reload(wait_until='networkidle')
            expect(loc('.zone-card')).to_have_count(4)
            act('zones');act('reset');act('apply')
            expect(loc('.zone-card')).to_have_count(3)
            print('PASS draw, edit, persist, reset.')
            act('review');loc('#memo').fill('自测记录');act('confirm')
            expect(loc('#reviewTag')).to_contain_text('已复核')
            act('report');expect(loc('#report')).to_contain_text('自测记录')
            with page.expect_download() as d:
                act('csv')
            assert '自测记录' in d.value.path().read_text(encoding='utf-8-sig')
            snap('report')
            act('close');act('alerts')
            expect(loc('.logitem').first).to_be_visible()
            loc('.logitem').first.click()
            expect(loc('dialog')).to_be_hidden()
            if '东京' in loc('#name').inner_text():
                act('demo')
                expect(loc('#name')).to_contain_text('黎黄陂')
            print('PASS review, report, UTF-8 CSV, alert recall.')
            act('demo')
            expect(loc('#name')).to_contain_text('东京')
            expect(loc('#media-info')).not_to_contain_text('第 1 /',timeout=6000)
            loc('.mark').first.click()
            expect(loc('#dial strong')).to_have_text('趋势提醒')
            loc('.mark').last.click()
            expect(loc('#dial strong')).to_have_text('橙色预警')
            loc('[data-frame="16"]').click()
            expect(loc('#stats .stat b').first).to_have_text('362')
            snap('walk')
            act('peak')
            act('prev');act('next')
            act('flow');act('close')
            check_inspector(page,url,snap)
            act('demo')
            expect(loc('#name')).to_contain_text('黎黄陂')
            print('PASS video playback, seeking and motion.')
            act('import')
            loc('#file').set_input_files(str(base/'samples'/'street.png'))
            expect(loc('#detector')).to_have_value('s')
            assert loc('#detector option[value=m]').is_enabled()==health['detectorM']
            loc('#task-name').fill('测试导入 · 画面')
            act('run')
            expect(loc('#name')).to_contain_text('测试导入',timeout=60000)
            expect(loc('#stats .stat b').first).to_have_text('117')
            expect(loc('#estimator')).to_contain_text('YOLOX-S')
            key=loc('#scene-img').get_attribute('src').split('/')[2]
            assert page.request.get(url+'/api/results/'+key).json()['detector']=='s'
            act('history')
            loc(f'[data-delete="{key}"]').click()
            act('deleteNow')
            expect(loc('#modalTitle')).to_have_text('分析记录')
            expect(loc('.logitem').first).to_be_visible()
            expect(loc(f'[data-delete="{key}"]')).to_have_count(0)
            act('close')
            print('PASS real upload, history and deletion.')
            for x,y in [(1280,720),(1024,768),(768,1024),(390,844),(360,720)]:
                page.set_viewport_size({"width":x,"height":y})
                page.wait_for_timeout(200)
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),x
                if x==390:snap('mobile')
            assert not errors,errors
            print('PASS responsive widths and console.')
        except Exception:
            print(errors,loc('body').inner_text()[-550:])
            snap('failed-ui')
            raise
        finally:
            b.close()
if __name__=='__main__':
    check()
