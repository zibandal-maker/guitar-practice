/* 피아노 채보: 후처리(원 파이썬 구현과 같은 결과인지), 조각 이어붙이기, 손 나누기, MusicXML, 큰보표 그리기 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { postprocess, enframe, deframe, SEG_SAMPLES, SEG_FRAMES, KEYS, resampleTo16k } from '../src/lib/piano/pianoPost.js';
import { splitHands, buildPianoScore } from '../src/lib/piano/pianoScore.js';
import { pianoScoreToMusicXml } from '../src/lib/piano/musicxml.js';
import { pianoNotesToMidiBytes } from '../src/lib/piano/pianoMidi.js';

function u8f(b64){ const b = Buffer.from(b64, 'base64'); const f = new Float32Array(b.length); for(let i=0;i<b.length;i++) f[i] = Math.fround(Math.round(b[i]) / 255); return f; }

test('후처리 결과가 원 파이썬 구현(piano_transcription_inference)과 같다', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/piano-post.json', import.meta.url)));
  /* 파이썬은 (round(x*255)/255).astype(float32) → 같은 float32 값 */
  const raw = { frames: fx.F, regOnset: u8f(fx.regOnset), regOffset: u8f(fx.regOffset), frame: u8f(fx.frame), velocity: u8f(fx.velocity),
    pedalFrame: u8f(fx.pedalFrame), regPedalOffset: u8f(fx.regPedalOffset) };
  const r = postprocess(raw);
  const mine = r.notes.map(n => [n.start, n.start + n.dur, n.midi, n.amp]).sort((a,b) => a[2]-b[2] || a[0]-b[0]);
  const ref = fx.notes.slice().sort((a,b) => a[2]-b[2] || a[0]-b[0]);
  assert.equal(mine.length, ref.length);
  assert.ok(ref.length > 100);
  for(let i=0;i<ref.length;i++){
    assert.equal(mine[i][2], ref[i][2]);
    for(const k of [0,3]) assert.ok(Math.abs(mine[i][k] - ref[i][k]) < 1e-4, `note ${i} col ${k}: ${mine[i][k]} vs ${ref[i][k]}`);
    /* 길이는 최소 0.02초로 잡으므로 그보다 긴 것만 끝 시각 비교 */
    if(ref[i][1] - ref[i][0] > 0.02) assert.ok(Math.abs(mine[i][1] - ref[i][1]) < 1e-4, `note ${i} offset`);
  }
  assert.equal(r.pedals.length, fx.pedals.length);
  r.pedals.forEach((p, i) => { assert.ok(Math.abs(p.start - fx.pedals[i][0]) < 1e-4); assert.ok(Math.abs(p.end - fx.pedals[i][1]) < 1e-4); });
});

test('10초 조각 나누기·이어 붙이기: 프레임 수와 위치가 맞다', () => {
  const sec = 23.4, audio = new Float32Array(Math.round(sec*16000));
  const segs = enframe(audio);
  /* 패딩 30초 → 5초 간격 조각 5개 */
  assert.equal(segs.length, 5);
  segs.forEach(s => assert.equal(s.length, SEG_SAMPLES));
  /* 조각마다 '전체 기준 프레임 번호'를 값으로 넣어, 이어 붙인 뒤 연속인지 본다 */
  const outs = segs.map((_, i) => { const a = new Float32Array(SEG_FRAMES*2); for(let f=0; f<SEG_FRAMES; f++){ a[f*2] = i*500 + f; a[f*2+1] = -1; } return a; });
  const d = deframe(outs, 2);
  assert.equal(d.length / 2, 3000);
  for(let f=0; f<3000; f++) assert.equal(d[f*2], f);
  assert.equal(deframe([outs[0]], 2).length, SEG_FRAMES*2);
});

test('16kHz로 바꾸기: 길이와 사인파 주파수 유지', () => {
  const sr = 22050, x = new Float32Array(sr); for(let i=0;i<sr;i++) x[i] = Math.sin(2*Math.PI*440*i/sr);
  const y = resampleTo16k(x, sr);
  assert.equal(y.length, 16000);
  let zc = 0; for(let i=1;i<y.length;i++) if(y[i-1] < 0 && y[i] >= 0) zc++;
  assert.ok(Math.abs(zc - 440) <= 2, 'zero crossings ' + zc);
});

const p = 0.5, beats = []; for(let i=0;i<80;i++) beats.push(0.1 + i*p);
const an = { beats, meter: 4, downbeat: 0, bpm: 120, swing: false, duration: 30 };
/* 왼손: 2분음표 베이스 + 화음, 오른손: 8분음표 멜로디, 기준음에 걸친 화음 하나 */
const notes = [];
for(let b=0;b<8;b++){ notes.push({ start: 0.1 + b*2*p, dur: 2*p, midi: 36 + (b%4)*2, amp: .7, vel: 90 }); notes.push({ start: 0.1 + b*2*p, dur: 2*p, midi: 48, amp: .5 }); notes.push({ start: 0.1 + b*2*p, dur: 2*p, midi: 52, amp: .5 }); }
for(let i=0;i<32;i++) notes.push({ start: 0.1 + i*p/2, dur: p/2, midi: 72 + [0,2,4,5,7,9,11,12][i%8] + (i%5===0?1:0), amp: .8 });
notes.push({ start: 0.1 + 16*p, dur: p, midi: 57, amp: .6 }, { start: 0.1 + 16*p, dur: p, midi: 59, amp: .6 }, { start: 0.1 + 16*p, dur: p, midi: 64, amp: .6 }, { start: 0.1 + 16*p, dur: p, midi: 67, amp: .6 });

test('손 나누기: 기준음, 걸친 화음은 큰 간격에서 나눔', () => {
  const h = splitHands(notes, 60);
  assert.ok(h.lh.every(n => n.midi < 60));
  const at = (t) => (n) => Math.abs(n.start - (0.1 + 16*p)) < 1e-6 && n.midi >= 57 && n.midi <= 67;
  /* 57,59 | 64,67 : 59→64 간격(5)이 제일 큼 */
  assert.deepEqual(h.lh.filter(at()).map(n=>n.midi).sort(), [57,59]);
  assert.deepEqual(h.rh.filter(at()).map(n=>n.midi).sort(), [64,67]);
  /* 기준음을 올리면 왼손이 늘어남 */
  assert.ok(splitHands(notes, 67).lh.length > h.lh.length);
});

test('양손 마디가 같은 수로 정렬되고 MusicXML이 올바르다', () => {
  const sc = buildPianoScore(notes, an, { split: 60 });
  assert.ok(sc.measures.length >= 4);
  sc.measures.forEach(m => {
    const sum = (its) => its.reduce((s, it) => s + it.len, 0);
    assert.equal(sum(m.rh), sc.barSlots); assert.equal(sum(m.lh), sc.barSlots);
  });
  assert.ok(sc.rhEvents.every(e => e.id[0] === 'r') && sc.lhEvents.every(e => e.id[0] === 'l'));
  const xml = pianoScoreToMusicXml(sc, { title: '테스트 & <곡>' });
  const doc = new JSDOM(xml, { contentType: 'text/xml' }).window.document;
  assert.equal(doc.getElementsByTagName('parsererror').length, 0);
  const ms = [...doc.getElementsByTagName('measure')];
  assert.equal(ms.length, sc.measures.length);
  assert.equal(doc.querySelector('work-title').textContent, '테스트 & <곡>');
  /* 각 마디: 오선별 길이 합 = 마디 길이 (화음 둘째 음부터는 길이를 더하지 않음) */
  for(const m of ms){
    const dur = { 1: 0, 2: 0 };
    for(const n of m.getElementsByTagName('note')){
      if(n.getElementsByTagName('chord').length) continue;
      dur[n.querySelector('staff').textContent] += +n.querySelector('duration').textContent;
    }
    assert.equal(dur[1], sc.barSlots); assert.equal(dur[2], sc.barSlots);
  }
  /* 붙임줄 짝이 맞음 */
  const starts = doc.querySelectorAll('tie[type="start"]').length, stops = doc.querySelectorAll('tie[type="stop"]').length;
  assert.equal(starts, stops);
  assert.ok(doc.querySelectorAll('clef sign')[1].textContent === 'F');
});

test('MIDI: 두 트랙, 세기, 페달', async () => {
  const { Midi } = await import('@tonejs/midi');
  const bytes = pianoNotesToMidiBytes(notes.map(n => Object.assign({ vel: 64 }, n)), [{ start: 1, end: 2 }], an, { t0: 0 }, 60);
  const m = new Midi(bytes);
  assert.equal(m.tracks.length, 2);
  assert.equal(m.tracks[0].notes.length + m.tracks[1].notes.length, notes.length);
  assert.ok(Math.abs(m.tracks[0].notes[0].velocity - 64/127) < 0.02);
  assert.equal((m.tracks[1].controlChanges[64] || []).length, 2);
});

test('큰보표 그리기 (jsdom)', async () => {
  const dom = new JSDOM('<!doctype html><div id="c"></div>', { pretendToBeVisual: true });
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  dom.window.HTMLCanvasElement.prototype.getContext = function(){ return { font:'', save(){}, restore(){},
    measureText: (t) => ({ width: String(t).length*7, actualBoundingBoxAscent:8, actualBoundingBoxDescent:2, fontBoundingBoxAscent:9, fontBoundingBoxDescent:3 }) }; };
  dom.window.SVGElement.prototype.getBBox = function(){ return { x:0, y:0, width:(this.textContent||'').length*7, height:10 }; };
  const { renderPianoScore } = await import('../src/lib/piano/pianoRender.js');
  for(const a of [an, Object.assign({}, an, { swing: true, meter: 3 })]){
    const sc = buildPianoScore(notes, a, { split: 60 });
    const el = document.getElementById('c');
    const r = renderPianoScore(el, sc, { width: 1000, onMeasureClick(){} });
    const svg = el.querySelector('svg');
    assert.ok(svg); assert.equal(r.perRow, 4);
    assert.ok(svg.querySelectorAll('.vf-stavenote').length > 40);
  }
});

test('재즈 트리오용: 피아노·그 외·기타 파트를 더한 모노', async () => {
  const { stemsMonoSum, PRESETS } = await import('../src/lib/stems/mixer.js');
  const n = 100, mk = (v) => [new Int16Array(n).fill(v), new Int16Array(n).fill(v)];
  const rec = { sr: 10, length: n, names: ['drums','bass','other','vocals','guitar','piano'],
    stems: { drums: mk(1000), bass: mk(2000), other: mk(300), vocals: mk(5000), guitar: mk(200), piano: mk(100) } };
  const m = stemsMonoSum(rec, ['piano','other','guitar'], 1, 5);
  assert.equal(m.length, 40);
  assert.ok(Math.abs(m[0] - (600*2)/65536) < 1e-9);
  assert.deepEqual(PRESETS.pianoTrio.gains, { drums:0, bass:0, other:1, vocals:0, guitar:1, piano:1 });
});
