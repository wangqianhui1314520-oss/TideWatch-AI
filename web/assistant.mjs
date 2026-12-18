import {analyze,snapshot} from './evidence.mjs'
import {colors,levels,zoneCode} from './logic.mjs'
import {icon,esc} from './draw.mjs'

function orb(){
  const rings=Array.from({length:22},(_,i)=>`<ellipse rx="${16+i*.46}" ry="${41-i*.39}" transform="rotate(${(i*180/22).toFixed(2)})" stroke="${i<13?'#4cf9d4':'#84bdff'}" stroke-width="1.26" opacity=".9"/>`).join('')
  return `<svg viewBox="-52 -52 104 104" class="tide-orb" fill="none" aria-hidden="true"><circle r="48" stroke="#62e8ef" opacity=".35" stroke-dasharray="2 5"/><g>${rings}</g><circle r="9" fill="#adffef"/></svg>`
}

function glyph(name){
  const icons={
    mic:'<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v3m-3 0h6"/>',
    mute:'<path d="M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5"/>',
    speak:'<path d="M3 9h4l5-4v14l-5-4H3zM15 9q3 3 0 6M18 6q6 6 0 12"/>',
    stop:'<rect x="5" y="5" width="14" height="14" rx="3" fill="currentColor"/>'
  }
  return `<svg aria-hidden="true" class="i" viewBox="0 0 24 24">${icons[name]}</svg>`
}

async function capture(onLimit){
  if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext)throw Error('此浏览器不支持录音，请改用 Chrome 或 Edge。')
  const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false})
  let audio,source,processor,timeout,n=0
  const pcm=new Int16Array(16000*15)
  const release=()=>{
    clearTimeout(timeout)
    stream.getTracks().forEach(t=>t.stop())
    if(processor)processor.onaudioprocess=null
    processor?.disconnect()
    source?.disconnect()
    audio?.close().catch(()=>{})
  }
  try{
    audio=new AudioContext({sampleRate:16000})
    await audio.resume()
    source=audio.createMediaStreamSource(stream)
    processor=audio.createScriptProcessor(2048,1,1)
    processor.onaudioprocess=e=>{
      const values=e.inputBuffer.getChannelData(0)
      for(let i=0;i<values.length&&n<pcm.length;i++)pcm[n++]=Math.round(Math.max(-1,Math.min(1,values[i]))*32767)
      if(n===pcm.length)onLimit()
    }
    source.connect(processor)
    processor.connect(audio.destination)
    timeout=setTimeout(onLimit,15000)
    return ()=>{release();return pcm.slice(0,n)}
  }catch(err){release();throw err}
}

async function send(path,data,signal){
  const audio=path==='listen'
  const response=await fetch('/api/assistant/'+path,{method:'POST',signal,
    headers:{'Content-Type':audio?'application/octet-stream':'application/json','X-Tide-Local':'1'},
    body:audio?data:JSON.stringify(data)})
  const result=await response.json()
  if(!response.ok)throw Error(result.detail||'服务暂不可用')
  return result
}

export function setupAssistant(app){
  const $=s=>document.querySelector(s)
  const box=$('#assistant'),launch=$('#ai-launch')
  let version=null,previous=null,history=[],voiced=false,config={},cloud=false
  let captureEnd=null,op=null,state='',gen=0,voiceGen=0,lastAlert=0,alertSeen=new Set()
  const states={idle:'待命',asking:'查询中…',recording:'正在听 · 再点结束',starting:'请求麦克风…',transcribing:'正在转写…',speaking:'播报中'}
  launch.innerHTML=orb()+'潮汐助手'
  box.innerHTML=`<div class="ai-head row">
    ${orb()}<div><strong>潮汐助手</strong><button id="ai-mode" title="切换本地或联网问答">本地指令</button></div>
    <button class="icon" id="ai-audio" title="开启语音朗读和回放提醒" aria-label="语音播报" aria-pressed="false">${glyph('mute')}</button>
    <button class="icon" id="ai-reset" aria-label="清空对话" title="清空对话">${icon('rotate-ccw')}</button>
    <button class="icon" id="ai-close" title="回到风险研判" aria-label="关闭助手">${icon('x')}</button>
    </div>
    <button id="ai-fact" class="row" title="回到风险研判"></button>
    <div id="ai-log" role="log" aria-live="polite" aria-label="研判对话"></div>
    <div id="ai-state" role="status" hidden></div>
    <div id="ai-suggestions"></div>
    <form id="ai-form" autocomplete="off">
      <button type="button" id="ai-mic" class="icon" aria-label="语音输入" title="本地语音识别 · 点击说话，再点结束">${glyph('mic')}</button>
      <input type="text" id="ai-input" maxlength="450" aria-label="提问" placeholder="问问潮汐，或点击麦克风" autocomplete="off">
      <button type="submit" id="ai-send" title="发送" aria-label="发送问题">${icon('send')}</button>
    </form>
    <div id="ai-notice"></div>`
  const log=$('#ai-log'),input=$('#ai-input'),mic=$('#ai-mic'),submit=$('#ai-send')
  function setState(s='idle'){
    if(s===state)return
    state=s;box.dataset.state=s
    const blocked=['asking','transcribing','starting'].includes(s), active=blocked||s==='recording'
    $('#ai-state').hidden=s==='idle'||s==='speaking'
    $('#ai-state').textContent=states[s]
    mic.disabled=blocked||!config.speech
    mic.innerHTML=glyph(s==='recording'?'stop':'mic')
    mic.setAttribute('aria-pressed',String(s==='recording'))
    input.readOnly=active
    box.setAttribute('aria-busy',String(active))
    submit.title=active||s==='speaking'&&!input.value?'停止':'发送'
    submit.setAttribute('aria-label',submit.title==='停止'?'停止':'发送问题')
    submit.innerHTML=submit.title==='停止'?glyph('stop'):icon('send')
  }
  function mode(){
    $('#ai-mode').innerHTML=(cloud?'DeepSeek V4.1 Flash':'本地指令')+icon('chevron-down')
    $('#ai-mode').setAttribute('aria-pressed',String(cloud))
    $('#ai-notice').textContent=cloud?'联网问答发送问题与匿名统计 · 影像及音频留在本机':'纯本地 · 仅支持常用指令，影像及音频不出本机'
    $('#ai-mode').title=cloud?'点击切到纯本地':'点击开启 DeepSeek 联网问答'
    mic.disabled=!config.speech
    mic.title=config.speech?'本地语音识别 · 点击说话，再点结束':config.model?'本地语音模型不可用':'正在加载本地语音模型'
  }
  async function init(){
    try{
      const res=await fetch('/api/assistant/status')
      if(!res.ok)return
      config=await res.json()
      cloud=config.configured&&localStorage.getItem('tide:cloud')!=='off'
    }catch{}
    mode()
  }
  let sound=null,audioUrl=null
  function stopVoice(){
    voiceGen++
    window.speechSynthesis?.cancel()
    sound?.pause();sound=null
    if(audioUrl){URL.revokeObjectURL(audioUrl);audioUrl=null}
    if(state==='speaking')setState()
  }
  async function speak(text){
    if(!voiced||box.hidden)return
    stopVoice()
    const serial=voiceGen
    const words=text.replace(/(\d)s\b/g,'$1秒').replace(/(\d+)%/g,'百分之$1')
    const voice=window.speechSynthesis?.getVoices().find(v=>v.localService&&/^zh[-_](CN|Hans)/i.test(v.lang))
    const finish=()=>{if(serial===voiceGen)stopVoice()}
    setState('speaking')
    if(voice){
      const msg=new SpeechSynthesisUtterance(words)
      msg.voice=voice;msg.lang=voice.lang;msg.rate=1.06
      msg.onend=finish
      msg.onerror=()=>{if(serial===voiceGen)windowsVoice()}
      window.speechSynthesis.speak(msg)
    }else await windowsVoice()
    async function windowsVoice(){
      try{
        const res=await fetch('/api/assistant/speak',{method:'POST',body:words,headers:{'X-Tide-Local':'1','Content-Type':'text/plain;charset=utf-8'}})
        if(!res.ok)throw Error()
        const wav=await res.blob()
        if(serial!==voiceGen)return
        audioUrl=URL.createObjectURL(wav)
        sound=new Audio(audioUrl)
        sound.onended=finish;sound.onerror=finish
        await sound.play()
      }catch{
        if(serial===voiceGen){app.notify('本机中文语音不可用，已保留字幕。');finish()}
      }
    }
  }
  function interrupt(){
    gen++
    op?.abort();op=null
    if(captureEnd){captureEnd();captureEnd=null}
    stopVoice();setState()
  }
  function bubble(html,className){
    const el=document.createElement('div')
    el.className=className;el.innerHTML=html;log.append(el)
    while(log.childElementCount>28)log.firstElementChild.remove()
    log.scrollTop=log.scrollHeight
  }
  function answer(message,source,links=[],zone='',talk=true){
    const buttons=links.map(l=>`<button data-jump="${l.idx}" data-z="${esc(zone)}">${icon('locate-fixed')}${esc(l.label)}</button>`).join('')
    bubble(`<div class="ai-byline">${icon('waves')} ${esc(source)}</div><p>${esc(message)}</p>`+(buttons?`<div class="ai-links">${buttons}</div>`:''),'ai-response')
    if(talk)speak(message)
  }
  function welcome(){
    const ctx=app.context()
    if(!ctx.doc)return
    const clip=ctx.rows.length>1
    log.innerHTML=`<div class="ai-welcome">${orb()}<b>想先看哪里？</b><p>${clip?'我可以回看触线画面、定位峰值，<br>也可以比较前后两个采样点。':'我可以解释分区预警、核对人数，<br>也可以帮你切换热力图。'}</p></div>`
    const examples=clip?['首次触线','定位峰值','切热力图','生成报告']:['现在有多少人','为何预警','切热力图','生成报告']
    $('#ai-suggestions').innerHTML=examples.map(q=>`<button type="button" data-prompt="${q}" title="本地快捷指令">${q}</button>`).join('')
  }
  function reset(){
    interrupt();previous=null;history=[];input.value=''
    welcome()
  }
  function toggle(open=box.hidden){
    if(!app.available())return
    if(!open)interrupt()
    box.hidden=!open;$('#panel').hidden=open
    launch.setAttribute('aria-expanded',String(open))
    if(open){
      if(!log.childElementCount)welcome()
      log.scrollTop=log.scrollHeight
      if(innerWidth<=940)box.scrollIntoView({block:'nearest'})
      else input.focus({preventScroll:true})
    }else launch.focus({preventScroll:true})
  }
  function update(playing){
    const {rows,idx,config:c,doc}=app.context()
    const v=rows[idx]
    if(rows!==version){
      version=rows;alertSeen.clear();lastAlert=0;reset()
    }
    const status=v.quality?'待核查':v.top.eta?'趋势提醒':levels[v.top.level]
    const tint=v.quality?'#acbfd2':colors[v.top.level]
    $('#ai-fact').style.setProperty('--tone',tint)
    $('#ai-fact').innerHTML=`<b>${status}</b><span>${doc.kind==='photo'?'单图':+v.t.toFixed(2)+'s'} · ${c.mode==='box'?'检测':'估算'} ${v.total} 人</span>${icon('chevron-right')}`
    if(playing&&!box.hidden&&voiced){
      const level=v.quality?0:v.top.level
      const event=level>=2&&level>lastAlert?'触线':lastAlert>=2&&level<2&&!v.quality?'回落':''
      lastAlert=level
      if(event&&!alertSeen.has(idx)&&['idle','speaking'].includes(state)){
        alertSeen.add(idx)
        answer(`回放 ${v.t}s，${event==='触线'?zoneCode(v.top.k)+' 区约 '+v.top.n+' 人，'+status:'各区均已低于预警线'}。`,'回放提醒',[{idx,label:'查看证据'}])
      }
    }
  }
  function jump(index,zone){
    const row=app.context().rows[index]
    if(!row)return
    const z=zone&&row.rows[zone.charCodeAt(0)-65]
    app.go(index,'zones',z?z.k:row.top.k)
    if(innerWidth<=940)$('#stage').scrollIntoView({block:'nearest'})
  }
  async function ask(text,quick=false){
    const question=text.trim()
    if(!question||!app.available())return
    if(/sk-[a-z0-9_-]{12,}/i.test(question)){input.value='';app.notify('请用「配置助手密钥」设置密钥，不要在对话中输入。');return}
    interrupt()
    if(!quick)input.value=''
    if(log.querySelector('.ai-welcome'))log.replaceChildren()
    bubble(esc(question),'ai-question')
    const ctx=app.context()
    if(ctx.previewTime!==null){
      answer('当前仅在预览，尚无该时刻的统计。请点「分析此刻」补算，或点时间柱选择已有采样。','采样说明')
      return
    }
    app.pause()
    const ticket=gen
    let plan=null,failure=''
    let local=analyze(ctx,question,null,previous)
    const explain=/为什么|怎么|区别|能否|是否|如何|依据|原因|合理|建议|应该|原理|准确|说明|怎样|解释|如何理解|能不能/.test(question)
    if(cloud&&!quick){
      op=new AbortController();setState('asking')
      const limit=setTimeout(()=>op?.abort(),19500)
      try{
        plan=await send('chat',{question,snapshot:snapshot(ctx),prior:history.slice(-3)},op.signal)
      }catch(e){failure=e.name==='AbortError'?'联网超时':e.message}
      finally{clearTimeout(limit)}
      if(ticket!==gen)return
      op=null;setState()
      history.push(question);history=history.slice(-3)
      const latest=app.context()
      if(ctx.rows!==latest.rows||ctx.idx!==latest.idx||ctx.view!==latest.view||latest.playing||latest.previewTime!==null||!app.available()){
        answer('画面已变化，本次回答已取消。请按新画面重新提问。','工作台',[],'',false)
        return
      }
    }
    if(plan&&local.intent==='other')local=analyze(ctx,question,plan,previous)
    let {intent,answer:textOut,links,zone,view}=local
    if(plan&&plan.intent==='other'&&explain&&!quick&&!['help','peak','first','before','trend','summary'].includes(intent)&&!/为什么.*(?:报警|预警|触线)/.test(question)){
      textOut=plan.answer;links=[];view='';intent='other'
    }
    if(intent==='other'){
      textOut=plan?.answer||'本地模式可以查人数、找峰值、回看首次触线或切换视图。自由问答需开启 DeepSeek。'
    }
    if(/分区|各区|区域/.test(question)&&/相加|总和|加起来|不等于|对不上/.test(question)){
      textOut='全图与各区使用同一个当前模型，分别统计。区域可能重叠，也可能没覆盖整幅画面，密度估算还会分别取整。因此各区之和不一定等于全图人数。'
      intent='other';view='';links=[]
    }
    // Do not present generative text as a numeric measurement.
    if(intent==='other'&&plan&&/(?:[0-9]+(?:[.,][0-9]+)?|[一二三四五六七八九十百千]+)\s*(?:秒|分钟|人(?!群|数|流)|%|％)/.test(textOut)){
      textOut='涉及具体测量值时，请以工作台为准。'+analyze(ctx,'现在有多少人').answer
    }
    if(intent!=='other')previous=local
    if(view)app.go(null,view,null)
    else if(links.length&&['peak','first','trend','before'].includes(intent))jump(links[0].idx,zone)
    else if(intent==='current')jump(ctx.idx,zone||textOut.match(/([A-F]) 区/)?.[1])
    const label=plan?(intent==='other'&&textOut===plan.answer?'DeepSeek · AI 回答':'DeepSeek · 工作台核算'):failure?failure+' · 已用本地指令':'本地研判'
    answer(textOut,label,links,zone,intent!=='report')
    if(intent==='report')app.report()
  }
  async function listen(){
    if(!app.available())return
    if(captureEnd){
      const ticket=gen
      const chunk=captureEnd();captureEnd=null
      setState('transcribing');op=new AbortController()
      try{
        const r=await send('listen',chunk,op.signal)
        if(ticket!==gen)return
        setState()
        if(!/^(停|停止|别说了|取消)[。！]?$/.test(r.text))await ask(r.text)
      }catch(e){
        if(ticket===gen){setState();app.notify(e.message)}
      }
      return
    }
    interrupt();const ticket=gen
    setState('starting')
    try{
      const end=await capture(listen)
      if(ticket!==gen){end();return}
      captureEnd=end;setState('recording')
    }catch{
      if(ticket===gen){setState();app.notify('无法使用麦克风，请检查设备和浏览器授权，或直接输入文字。')}
    }
  }
  $('#ai-mic').onclick=listen
  $('#ai-reset').onclick=reset
  $('#ai-fact').onclick=$('#ai-close').onclick=()=>toggle(false)
  launch.onclick=()=>toggle()
  $('#ai-mode').onclick=()=>{
    if(!config.configured){app.notify('请双击项目内「配置助手密钥.bat」，完成后刷新。');return}
    interrupt();cloud=!cloud
    localStorage.setItem('tide:cloud',cloud?'on':'off')
    history=[];mode()
    app.notify(cloud?'联网问答已开启，仅发送问题与匿名统计':'已切换到本地指令')
  }
  $('#ai-audio').onclick=e=>{
    voiced=!voiced
    const btn=e.currentTarget
    btn.setAttribute('aria-pressed',String(voiced))
    btn.title=voiced?'关闭语音朗读和回放提醒':'开启语音朗读和回放提醒'
    btn.innerHTML=glyph(voiced?'speak':'mute')
    if(!voiced)stopVoice()
    else if(['idle','speaking'].includes(state))speak('语音播报已开启。')
  }
  $('#ai-suggestions').onclick=e=>{
    if(e.target.dataset.prompt)ask(e.target.dataset.prompt,true)
  }
  $('#ai-form').onsubmit=e=>{
    e.preventDefault()
    if(!['idle','speaking'].includes(state)||state==='speaking'&&!input.value)return interrupt()
    ask(input.value)
  }
  input.oninput=()=>{if(state==='speaking')stopVoice()}
  log.onclick=e=>{
    const b=e.target.closest('[data-jump]')
    if(b&&app.available()){interrupt();jump(Number(b.dataset.jump),b.dataset.z)}
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupt()})
  window.speechSynthesis?.getVoices()
  setState();mode();init()
  return {update,interrupt,toggle}
}
