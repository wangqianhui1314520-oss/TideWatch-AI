// Run with Node 22.12+; all ports below are simulated, never OS serial devices.
import assert from 'node:assert/strict'
import {setImmediate as tick, setTimeout as wait} from 'node:timers/promises'
import {createLamp} from '../public/lamp.js'

Object.defineProperty(globalThis, 'navigator', {value: {}, configurable: true})
globalThis.window = new EventTarget()
const text = new TextDecoder()
const bytes = new TextEncoder()

class Board extends EventTarget {
  writes = []
  closed = 0
  auto = true
  readable = new ReadableStream({start: controller => { this.input = controller }})
  writable = new WritableStream({write: data => {
    const line = text.decode(data)
    this.writes.push(line)
    assert.ok(/^SENTINEL\/1 OPEN\n$|^[0-3-]\n$/.test(line))
    if (!this.auto) return
    if (line === 'SENTINEL/1 OPEN\n') this.reply('SENTINEL/1 OK\r\n')
    else this.reply('SENTINEL/1 ACK ' + line)
  }})
  reply(value) { this.input.enqueue(bytes.encode(value)) }
  async open(options) {
    assert.equal(options.baudRate, 9600)
    assert.equal(options.dataBits, 8)
    assert.equal(options.stopBits, 1)
    assert.equal(options.parity, 'none')
    if (this.auto) {
      this.reply('noise\r\nSENTI')
      this.reply('NEL/1 READY\r\n')
    }
  }
  async close() {
    this.closed++
    assert.equal(this.readable.locked || this.writable.locked, false)
  }
}

function choose(board) { navigator.serial = {requestPort: async () => board} }
const events = []
const lamp = createLamp(status => {
  assert.deepEqual(Object.keys(status).sort(), ['busy', 'connected', 'message'])
  events.push(status)
})
lamp.update(null)
assert.match(events.at(-1).message, /灯灭/)
for (const [value, name] of [[0,'蓝灯'],[1,'黄灯'],[2,'橙灯'],[3,'红灯']]) {
  lamp.update(value)
  assert.equal(lamp.level, value)
  assert.ok(lamp.message.includes(name))
}
assert.equal(await lamp.connect(), false) // No Web Serial support.
navigator.serial = {requestPort: async () => { throw new DOMException('cancel', 'NotFoundError') }}
assert.equal(await lamp.connect(), false)
assert.match(lamp.message, /取消/)
console.log('PASS preview, missing Web Serial and cancelled chooser')

const other = new Board()
other.auto = false
choose(other)
const unknown = createLamp()
unknown.update(3)
const timeout = unknown.connect()
await tick()
other.reply('READY\nSENTINEL/2 READY\nSENTINEL/1 OK\n' + 'x'.repeat(96) + 'SENTINEL/1 READY\n')
await tick()
assert.deepEqual(other.writes, []) // No probing of an unrecognized port.

const probe = new Board()
probe.auto = false
choose(probe)
const opening = lamp.connect()
await tick()
probe.reply('SENTINEL/1 READY\n')
await tick()
assert.deepEqual(probe.writes, ['SENTINEL/1 OPEN\n'])
assert.equal(lamp.connected, false)
probe.reply('SENTINEL/1 OK\r\n')
await tick()
assert.equal(probe.writes.at(-1), '3\n')
probe.reply('SENTINEL/1 ACK 1\n')
await tick()
assert.equal(lamp.connected, false)
probe.reply('SENTINEL/1 ACK 3\r\n')
assert.equal(await opening, true)
assert.equal(lamp.connected, true)
await lamp.disconnect()
assert.equal(probe.writes.at(-1), '-\n')
assert.equal(probe.closed, 1)
console.log('PASS two-way handshake, matching ACK and explicit OFF')

const board = new Board()
choose(board)
lamp.update(null)
assert.equal(await lamp.connect(), true)
for (const value of [0, 1, 2, 3, null, 1, '3', 2, -1, 3, NaN]) {
  lamp.update(value)
  await tick()
}
assert.deepEqual(board.writes, ['SENTINEL/1 OPEN\n','-\n','0\n','1\n','2\n','3\n','-\n',
  '1\n','-\n','2\n','-\n','3\n','-\n'])
lamp.update(0)
lamp.update(2)
lamp.update(3)
await tick()
assert.equal(board.writes.at(-1), '3\n')
const count = board.writes.length
await wait(1150)
assert.ok(board.writes.length > count)
assert.equal(board.writes.at(-1), '3\n')
board.auto = false
await wait(3300)
assert.equal(board.closed, 1)
assert.equal(lamp.connected, false)
assert.equal(board.writes.at(-1), '-\n')
assert.match(lamp.message, /未响应/)
console.log('PASS fragmented READY, four levels, null/invalid OFF, latest value, heartbeat and lost ACK')

assert.equal(await timeout, false)
assert.equal(other.closed, 1)
assert.deepEqual(other.writes, [])
assert.match(unknown.message, /超时/)
console.log('PASS unrelated port receives zero writes, handshake timeout')

const pulled = new Board()
choose(pulled)
assert.equal(await lamp.connect(), true)
pulled.dispatchEvent(new Event('disconnect'))
await tick()
assert.equal(lamp.connected || lamp.busy, false)
assert.equal(pulled.closed, 1)
const exited = new Board()
choose(exited)
assert.equal(await lamp.connect(), true)
window.dispatchEvent(new Event('pagehide'))
await tick()
assert.equal(exited.writes.at(-1), '-\n')
assert.equal(exited.closed, 1)
assert.equal(exited.readable.locked || exited.writable.locked, false)
console.log('PASS simulated unplug, reconnect, page exit, stream release')
