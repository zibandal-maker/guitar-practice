/* 음표(초 단위) → 곡의 박 격자에 맞춘 마디/이벤트 (악보·타브 공용 중간 형식). 순수 함수, Node 테스트 대상.
   note: { start(s), dur(s), midi, amp }
   an:   박자 분석 결과 { beats[], meter, downbeat, swing, sub, bpm } (없으면 120BPM 4/4 격자 가정) */
import { beatPosAt, timeAtBeatPos } from '../beatAnalysis.js';

var GUITAR_LO = 40, GUITAR_HI = 88; /* E2 ~ E6 (24프렛) */

function fallbackBeats(dur, bpm){
  var p = 60/(bpm||120), out = [];
  for(var t=0; t<=dur+p; t+=p) out.push(Math.round(t*10000)/10000);
  return out;
}

/* 격자: 스윙은 관례대로 8분음표로 적는다(셔플 느낌은 악보 위 표기), 그 외는 16분 */
function gridOf(an){ return an && an.swing ? 2 : 4; }

/* opts: { t0, t1, maxPoly(기본 4), minAmp(0~1), lo, hi(음역, 기본 기타), trim(앞뒤 빈 마디 빼기, 기본 true), idPrefix } */
function buildScore(notes, an, opts){
  opts = opts || {};
  var dur = (an && an.duration) || (notes.length ? Math.max.apply(null, notes.map(function(n){ return n.start+n.dur; })) : 0);
  var beats = an && an.beats && an.beats.length > 3 ? an.beats : fallbackBeats(Math.max(dur, opts.t1||0), an && an.bpm);
  var meter = (an && an.meter) || 4, down = (an && an.downbeat) || 0;
  var g = gridOf(an), barSlots = meter*g;
  var t0 = opts.t0 || 0, t1 = opts.t1 || dur;
  var maxPoly = opts.maxPoly || 4, minAmp = opts.minAmp || 0;
  var lo = opts.lo != null ? opts.lo : GUITAR_LO, hi = opts.hi != null ? opts.hi : GUITAR_HI, idp = opts.idPrefix || 'e';

  /* 범위가 걸친 마디들 */
  var p0 = beatPosAt(beats, t0), p1 = beatPosAt(beats, t1);
  var bar0 = Math.floor((p0 - down)/meter), bar1 = Math.floor((p1 - down - 1e-6)/meter);
  if(bar1 < bar0) bar1 = bar0;

  /* 1) 격자로 맞추기 */
  var q = [];
  notes.forEach(function(n){
    if(n.midi < lo || n.midi > hi) return;
    if(n.amp != null && n.amp < minAmp) return;
    if(n.start < t0 - 0.03 || n.start >= t1) return;
    var ps = beatPosAt(beats, n.start), pe = beatPosAt(beats, Math.min(n.start + n.dur, t1 + 2));
    var sSlot = Math.round((ps - down)*g);
    var eSlot = Math.max(sSlot + 1, Math.round((pe - down)*g));
    var bar = Math.floor(sSlot / barSlots);
    if(bar < bar0 || bar > bar1) return;
    q.push({ slot: sSlot, end: eSlot, midi: Math.round(n.midi), amp: n.amp == null ? 1 : n.amp, start: n.start });
  });
  /* 같은 위치·같은 음 중복 제거 */
  q.sort(function(a,b){ return a.slot - b.slot || a.midi - b.midi || b.amp - a.amp; });
  var uq = [];
  q.forEach(function(n){ var p = uq[uq.length-1]; if(p && p.slot === n.slot && p.midi === n.midi){ p.end = Math.max(p.end, n.end); return; } uq.push(n); });

  /* 2) 같은 위치 → 화음 이벤트 (너무 많으면 센 음 위주로 maxPoly개) */
  var evMap = {};
  uq.forEach(function(n){ (evMap[n.slot] = evMap[n.slot] || []).push(n); });
  var slots = Object.keys(evMap).map(Number).sort(function(a,b){ return a-b; });
  var events = slots.map(function(s){
    var ns = evMap[s].slice().sort(function(a,b){ return b.amp - a.amp; }).slice(0, maxPoly)
      .sort(function(a,b){ return a.midi - b.midi; });
    return { slot: s, end: Math.max.apply(null, ns.map(function(n){ return n.end; })), midis: ns.map(function(n){ return n.midi; }),
      amp: Math.max.apply(null, ns.map(function(n){ return n.amp; })) };
  });
  /* 3) 길이: 다음 이벤트 전까지로 자르고, 마디 경계에서 나눔(붙임줄) */
  for(var i=0; i<events.length; i++){
    var nx = events[i+1] ? events[i+1].slot : Infinity;
    events[i].end = Math.min(events[i].end, nx);
    events[i].id = idp + i;
  }
  var measures = [];
  for(var b=bar0; b<=bar1; b++){
    var ms = b*barSlots, me = ms + barSlots, items = [], cur = ms;
    events.forEach(function(ev){
      if(ev.end <= ms || ev.slot >= me) return;
      var s = Math.max(ev.slot, ms), e = Math.min(ev.end, me);
      if(s > cur) items.push({ rest: true, slot: cur, len: s - cur });
      items.push({ rest: false, slot: s, len: e - s, midis: ev.midis, ev: ev.id, tieFromPrev: ev.slot < ms, tieToNext: ev.end > me });
      cur = e;
    });
    if(cur < me) items.push({ rest: true, slot: cur, len: me - cur });
    measures.push({ index: b, number: b + 1, startTime: timeAtBeatPos(beats, ms/g + down), items: items });
  }
  /* 앞뒤로 완전히 빈 마디는 뺀다 (범위가 곡 시작 전·끝 뒤를 포함할 때) */
  function empty(m){ return m.items.every(function(it){ return it.rest; }); }
  if(opts.trim !== false){
    while(measures.length > 1 && empty(measures[0])) measures.shift();
    while(measures.length > 1 && empty(measures[measures.length-1])) measures.pop();
  }
  return { grid: g, meter: meter, barSlots: barSlots, measures: measures, events: events,
    swing: !!(an && an.swing), bpm: an && an.bpm, noBeatGrid: !(an && an.beats && an.beats.length > 3) };
}

/* 격자 칸 수 → 적을 수 있는 음표 길이들(큰 것부터, 박 경계를 넘지 않게) */
var DUR_TABLE = {
  4: [[16,'w',0],[12,'h',1],[8,'h',0],[6,'q',1],[4,'q',0],[3,'8',1],[2,'8',0],[1,'16',0]],
  2: [[8,'w',0],[6,'h',1],[4,'h',0],[3,'q',1],[2,'q',0],[1,'8',0]]
};
function splitDuration(slot, len, g, meter){
  var tbl = DUR_TABLE[g], out = [], s = slot, barSlots = g*meter;
  while(len > 0){
    var inBar = ((s % barSlots) + barSlots) % barSlots, inBeat = inBar % g, pick = null;
    for(var i=0; i<tbl.length; i++){
      var L = tbl[i][0];
      if(L > len) continue;
      if(L >= g){ if(inBeat !== 0 || inBar + L > barSlots) continue; }  /* 박 머리에서만, 마디 안에서 */
      else{
        if(inBeat + L > g) continue;                                    /* 박을 넘지 않게 */
        if(tbl[i][2] ? inBeat !== 0 : inBeat % L !== 0) continue;        /* 점음표는 박 머리, 나머지는 제 길이 단위 */
      }
      pick = tbl[i]; break;
    }
    if(!pick) pick = tbl[tbl.length-1];
    out.push({ slots: pick[0], dur: pick[1], dots: pick[2] });
    s += pick[0]; len -= pick[0];
  }
  return out;
}

export { buildScore, splitDuration, gridOf, GUITAR_LO, GUITAR_HI };
