// Web Serial is opt-in. In preview mode only the level is held in this page's memory.
const labels = ['蓝灯', '黄灯', '橙灯', '红灯']
const protocol = 'SENTINEL/1 '
const encoder = new TextEncoder()
const bytes = line => encoder.encode(line + '\n')

async function bestEffort(operation) {
  let timer
  try {
    await Promise.race([operation(), new Promise(resolve => { timer = setTimeout(resolve, 350) })])
  } catch { /* Unplugged ports may reject reads, writes and close(). */ }
  finally { clearTimeout(timer) }
}

export function createLamp(onChange = () => {}) {
  let level = null, current = null, closing = null
  let initialized = false
  let snapshot = {connected: false, busy: false, message: '内存预览 · 无数据，灯灭'}
  const token = () => level === null ? '-' : String(level)
  const label = () => labels[level] || '无数据，灯灭'

  function report(connected, busy, message) {
    snapshot = {connected, busy, message}
    onChange({...snapshot})
  }

  function shutdown(s, message, sendOff = true) {
    if (current !== s || !s) return closing || Promise.resolve()
    current = null
    clearTimeout(s.timeout)
    clearInterval(s.pulse)
    s.port?.removeEventListener?.('disconnect', s.unplug)
    report(false, true, '正在断开灯板')
    closing = (async () => {
      // Submit OFF immediately on pagehide. Firmware also has an independent timeout.
      if (sendOff && s.armed && s.writer) await bestEffort(() => s.writer.write(bytes('-')))
      if (s.reader) {
        await bestEffort(() => s.reader.cancel())
        s.reader.releaseLock()
      }
      if (s.writer) {
        if (s.writing) await bestEffort(() => s.writer.abort())
        s.writer.releaseLock()
      }
      if (s.opened) await bestEffort(() => s.port.close())
    })().finally(() => {
      closing = null
      report(false, false, message)
      s.finish?.(false)
    })
    return closing
  }

  async function write(s, line) {
    if (current !== s || s.writing) return
    s.writing = true
    try {
      await s.writer.write(bytes(line))
    } catch {
      if (current === s) void shutdown(s, '灯板写入失败 · 内存预览', false)
    } finally {
      s.writing = false
      // Collapse updates during a pending write to the newest value.
      if (current === s && s.armed && line !== token()) void write(s, token())
    }
  }

  function receive(s, line) {
    if (current !== s) return
    if (line === protocol + 'READY') {
      if (s.armed) void shutdown(s, '灯板已重置 · 请重新连接', false)
      else if (!s.opening) {
        s.opening = true
        void write(s, protocol + 'OPEN')
      }
    } else if (line === protocol + 'OK' && s.opening && !s.armed) {
      s.armed = true
      s.lastAck = performance.now()
      void write(s, token())
      s.pulse = setInterval(() => {
        if (current !== s) return
        if (performance.now() - s.lastAck >= 2800) {
          void shutdown(s, '灯板未响应 · 内存预览')
        } else void write(s, token())
      }, 1000)
    } else if (s.armed && line === protocol + 'ACK ' + token()) {
      s.lastAck = performance.now()
      clearTimeout(s.timeout)
      if (!s.ready || s.ack !== level) {
        s.ready = true
        s.ack = level
        report(true, false, '灯板已确认 · ' + label())
        s.finish(true)
      }
    }
  }

  async function read(s) {
    let line = '', overflow = false
    try {
      while (current === s) {
        const {done, value} = await s.reader.read()
        if (done) break
        for (const b of value) {
          if (b === 10) {
            if (!overflow) receive(s, line.replace(/\r$/, ''))
            line = ''
            overflow = false
          } else if (line.length < 64) line += String.fromCharCode(b)
          else overflow = true
        }
      }
    } catch { /* EOF and unplug both return to preview. */ }
    if (current === s) void shutdown(s, '灯板断线 · 内存预览', false)
  }

  async function connect() {
    if (current || closing) return snapshot.connected
    if (!globalThis.navigator?.serial?.requestPort) {
      report(false, false, '当前浏览器不支持串口 · 内存预览')
      return false
    }
    const s = current = {}
    report(false, true, '请选择预警灯板串口')
    try {
      s.port = await navigator.serial.requestPort()
      if (current !== s) return false
      s.unplug = () => { void shutdown(s, '灯板断线 · 内存预览', false) }
      s.port.addEventListener?.('disconnect', s.unplug)
      await s.port.open({baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none'})
      if (current !== s) {
        await bestEffort(() => s.port.close())
        return false
      }
      s.opened = true
      s.reader = s.port.readable.getReader()
      s.writer = s.port.writable.getWriter()
      report(false, true, '等待灯板握手')
      const result = new Promise(resolve => { s.finish = resolve })
      s.timeout = setTimeout(() => { void shutdown(s, '握手超时 · 请核对灯板与固件') }, 7500)
      void read(s) // Passive discovery: no serial writes until the expected greeting arrives.
      return result
    } catch (error) {
      await shutdown(s, error.name === 'NotFoundError' ? '已取消连接 · 内存预览' : '串口打开失败 · 内存预览')
      return false
    }
  }

  function update(next) {
    const value = Number.isInteger(next) && next >= 0 && next <= 3 ? next : null
    if (level === value && initialized) return
    initialized = true
    level = value
    if (current?.armed) void write(current, token())
    else if (!current && !closing && !snapshot.busy) report(false, false, '内存预览 · ' + label())
  }

  const disconnect = () => shutdown(current, '已断开 · 内存预览')
  globalThis.window?.addEventListener('pagehide', disconnect)
  return {
    connect, disconnect, update,
    get level() { return level },
    get connected() { return snapshot.connected },
    get busy() { return snapshot.busy },
    get message() { return snapshot.message }
  }
}
