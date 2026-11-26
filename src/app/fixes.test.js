// Comprehensive regression tests for all fixes on the `fixes` branch.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compile, parseExpr, toSource } from '../engine/expr.js'
import { FormulaBlender } from '../engine/smooth.js'
import { run } from '../lang/draw.js'
import { ArtRenderer } from '../lang/artRenderer.js'
import { PixelRenderer } from '../scene/renderer.js'
import { build } from '../scene/blossomNight.js'
import { textToArt } from '../art/convert.js'
import { cleanMotion, cleanExplore, cleanScene, cleanSaved, parseProjectFile, serialiseProject } from './project.js'

function fakeCanvas() {
  const ctx = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {},
    set fillStyle(v) {}, set globalCompositeOperation(v) {},
  }
  return { width: 0, height: 0, getContext: () => ctx }
}

test('CR-13: modulo by zero returns 0 without NaN poisoning', () => {
  const fn = compile('10 + (x % 0)', ['x']).fn
  assert.equal(fn({ x: 5 }), 10)
  assert.equal(compile('x % 0', ['x']).fn({ x: 7 }), 0)
})

test('BUG-010: safe integers survive toSource without precision loss', () => {
  const src = '1000000000001 - 1000000000000'
  const ast = parseExpr(src, []).ast
  const wrapped = { type: 'call', name: 'abs', args: [ast] }
  const out = toSource(wrapped)
  assert.equal(compile(out, []).fn({}), 1)
})

test('BUG-012: LINE includes endpoint for fractional distances', () => {
  const r = run('CANVAS 8 8\nMOVE 1 1\nLINE 1.5 1')
  assert.ok(r.ok)
  const coords = r.art.pixels.map((p) => `${p.x},${p.y}`)
  assert.deepEqual(coords, ['1,1', '2,1'])
})

test('CR-11: sliced commands (TURN RIGHT / COLOR HSL) work inside REPEAT loops', () => {
  const r = run('CANVAS 32 32\nMOVE 16 16\nREPEAT 4 { COLOR HSL 120 100 50\nPAINT 4\nTURN RIGHT 90 }')
  assert.ok(r.ok)
  assert.equal(r.art.pixels.length, 16)
})

test('BUG-011: layer named constructor computes valid animation centres', () => {
  const r = run('CANVAS 8 8\nLAYER constructor\nMOVE 1 1\nDOT\nMOVE 3 1\nDOT\nANIMATE constructor { dx = cx }')
  assert.ok(r.ok)
  const renderer = new ArtRenderer(fakeCanvas())
  renderer.setArt(r.art)
  assert.equal(renderer.items[0].cx, 2)
  assert.equal(renderer.items[0].cy, 1)
  renderer.frame(0, 0, { amp: 1, glow: 1, mx: -1000, my: -1000 })
  const d = renderer.img.data
  // pixel at x=1 + cx(2) = 3, y=1 should be painted white
  const idx = (1 * 8 + 3) * 4
  assert.equal(d[idx], 255)
})

test('BUG-006: large finite displacements recover cleanly in particle mode', () => {
  const r = new ArtRenderer(fakeCanvas())
  r.setArt(run('CANVAS 8 8\nDOT\nANIMATE { dx = 1e40 }').art)
  r.setMode('particles')
  for (let i = 0; i < 5; i++) r.frame(i / 60, 1 / 60, { amp: 1, glow: 1, mx: -1000, my: -1000 })
  assert.ok(Number.isFinite(r.px[0]))
  r.setArt(run('CANVAS 8 8\nDOT').art)
  for (let i = 0; i < 10; i++) r.frame(i / 60, 1 / 60, { amp: 1, glow: 1, mx: -1000, my: -1000 })
  assert.ok(Number.isFinite(r.px[0]))
})

test('CR-01: negative petal count in PixelRenderer does not throw RangeError', () => {
  const pr = new PixelRenderer(fakeCanvas())
  pr.setScene(build('sakura', 0.6))
  pr.setParams({ petals: -15 })
  assert.doesNotThrow(() => pr.updatePetals(0, 1 / 60))
  assert.equal(pr.petals.length, 0)
})

test('CR-05: FormulaBlender snapshots active transition on rapid set()', () => {
  const bl = new FormulaBlender(1)
  bl.set({ dx: () => 0 })
  const out1 = bl.set({ dx: () => 10 })
  bl.tick(0.5) // k = 0.5 -> smoothstep(0.5) = 0.5 -> value = 5
  assert.equal(out1.dx({}), 5)
  const out2 = bl.set({ dx: () => 20 }) // interrupts mid-transition
  assert.equal(out2.dx({}), 5) // must start at 5, not jump back to 0!
  bl.tick(1)
  assert.equal(out2.dx({}), 20)
})

test('CR-12: textToArt returns safe empty art when document is undefined', () => {
  const art = textToArt('MORPH')
  assert.equal(art.width, 24)
  assert.deepEqual(art.pixels, [])
})

test('BUG-001 & BUG-005: scene state and motion/explore Feel settings persist cleanly', () => {
  const m = cleanMotion({ key: 'breeze', mode: 'particles', amp: 2.5, speed: 1.8, glow: 2, trails: false })
  assert.equal(m.amp, 2.5)
  assert.equal(m.speed, 1.8)
  assert.equal(m.glow, 2)
  assert.equal(m.trails, false)

  const e = cleanExplore({ preset: 'silk', amp: 2.1, speed: 0.4 })
  assert.equal(e.amp, 2.1)
  assert.equal(e.speed, 0.4)

  const sc = cleanScene({ palette: 'frost', params: { wind: 1.4, petals: 120 }, sources: { sway: '42' } })
  assert.equal(sc.palette, 'frost')
  assert.equal(sc.params.wind, 1.4)
  assert.equal(sc.sources.sway, '42')

  const json = serialiseProject({ origin: 'code', code: 'DOT', name: 'x' }, m, e, sc, 'scene')
  const parsed = parseProjectFile(json)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.view, 'scene')
  assert.equal(parsed.scene.palette, 'frost')
  assert.equal(parsed.scene.sources.sway, '42')
  assert.equal(cleanSaved({ view: 'scene', scene: sc }).view, 'scene')
})
