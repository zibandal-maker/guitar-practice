/* 악보 그리기 연기 테스트(jsdom): 실제 브라우저 레이아웃은 아니지만, VexFlow로 오선보+타브가
   예외 없이 그려지고 붙임줄·타브 음 수가 맞는지 확인한다. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><div id="c"></div>', { pretendToBeVisual: true });
globalThis.window = dom.window; globalThis.document = dom.window.document;
/* jsdom에는 canvas 글자 측정·getBBox가 없어서 대략값으로 대체 */
dom.window.HTMLCanvasElement.prototype.getContext = function(){ return { font:'', save(){}, restore(){},
  measureText: (t) => ({ width: String(t).length*7, actualBoundingBoxAscent:8, actualBoundingBoxDescent:2, fontBoundingBoxAscent:9, fontBoundingBoxDescent:3 }) }; };
dom.window.SVGElement.prototype.getBBox = function(){ return { x:0, y:0, width:(this.textContent||'').length*7, height:10 }; };

const { renderScore } = await import('../src/lib/transcribe/render.js');
const { buildScore } = await import('../src/lib/transcribe/score.js');
const { assignTab } = await import('../src/lib/transcribe/guitarTab.js');

const p = 0.6, beats = []; for(let i=0;i<60;i++) beats.push(0.2 + i*p);
const notes = [];
[40,43,45,40,43,46,45].forEach((m,i) => notes.push({ start: 0.2 + i*p/2, dur: p/2, midi: m, amp: .8 }));
[40,47,52,55,59,64].forEach(m => notes.push({ start: 0.2 + 4*p, dur: 5*p, midi: m, amp: .6 })); /* 마디를 넘는 화음 */
for(let i=0;i<24;i++) notes.push({ start: 0.2 + 12*p + i*p/4, dur: p/4, midi: 60 + (i%7), amp: .7 }); /* 16분음표·임시표 */

for(const an of [
  { beats, meter: 4, downbeat: 0, bpm: 100, swing: false, duration: 40 },
  { beats, meter: 3, downbeat: 1, bpm: 100, swing: true, duration: 40 }
]){
  test(`오선보+타브 그리기 (${an.meter}/4${an.swing ? ', 셔플' : ''})`, () => {
    const sc = buildScore(notes, an, { maxPoly: 6 });
    const tab = assignTab(sc.events);
    const el = document.getElementById('c');
    const r = renderScore(el, sc, tab, { width: 1000, onTabNoteClick(){}, onMeasureClick(){} });
    const svg = el.querySelector('svg');
    assert.ok(svg);
    assert.equal(r.perRow, 4);
    const tabNotes = svg.querySelectorAll('.vf-tabnote').length;
    const firstEvents = sc.measures.flatMap(m => m.items).filter(it => !it.rest && !it.tieFromPrev).length;
    assert.equal(tabNotes, firstEvents);
    assert.ok(svg.querySelectorAll('.vf-stavetie').length >= 1, '붙임줄이 없음');
  });
}
