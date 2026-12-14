/* 피아노 음표 → 양손(오른손: 높은음자리표, 왼손: 낮은음자리표) 마디 구조. 순수 함수, Node 테스트 대상.
   손 나누기는 기준음(기본 가운데 도=60) 위아래로 나눈다. 동시에 누른 화음이 기준음에 걸치면
   화음 안의 큰 간격에서 나눠 한 손 화음이 위아래로 찢어지지 않게 한다. */
import { buildScore } from '../transcribe/score.js';

var PIANO_LO = 21, PIANO_HI = 108;

/* notes: [{start, dur, midi, amp}] → { rh:[], lh:[] } */
function splitHands(notes, split){
  split = split || 60;
  var rh = [], lh = [], i = 0, ns = notes.slice().sort(function(a,b){ return a.start - b.start || a.midi - b.midi; });
  while(i < ns.length){
    /* 거의 동시에 시작한 음 묶음 (40ms) */
    var j = i + 1; while(j < ns.length && ns[j].start - ns[i].start < 0.04) j++;
    var grp = ns.slice(i, j).sort(function(a,b){ return a.midi - b.midi; });
    var cut = grp.findIndex(function(n){ return n.midi >= split; });
    if(cut > 0 && cut < grp.length){
      /* 기준음 근처(±5반음)에서 가장 큰 간격을 찾아 그 사이로 나눈다 */
      var best = cut, bestGap = grp[cut].midi - grp[cut-1].midi;
      for(var k = 1; k < grp.length; k++){
        var gap = grp[k].midi - grp[k-1].midi;
        if(gap > bestGap && Math.abs(grp[k].midi - split) <= 5 && Math.abs(grp[k-1].midi - split) <= 5){ best = k; bestGap = gap; }
      }
      cut = best;
    }
    if(cut < 0) cut = grp.length;
    for(var m = 0; m < grp.length; m++) (m < cut ? lh : rh).push(grp[m]);
    i = j;
  }
  return { rh: rh, lh: lh };
}

/* opts: { t0, t1, split, maxPoly, minAmp } */
function buildPianoScore(notes, an, opts){
  opts = opts || {};
  var dur = (an && an.duration) || (notes.length ? Math.max.apply(null, notes.map(function(n){ return n.start + n.dur; })) : 0);
  var t1 = opts.t1 || dur;
  var h = splitHands(notes, opts.split);
  var common = { t0: opts.t0 || 0, t1: t1, maxPoly: opts.maxPoly || 5, minAmp: opts.minAmp || 0, lo: PIANO_LO, hi: PIANO_HI, trim: false };
  var R = buildScore(h.rh, an, Object.assign({ idPrefix: 'r' }, common));
  var L = buildScore(h.lh, an, Object.assign({ idPrefix: 'l' }, common));
  var measures = R.measures.map(function(m, i){
    return { index: m.index, number: m.number, startTime: m.startTime, rh: m.items, lh: L.measures[i].items };
  });
  function empty(m){ return m.rh.every(function(it){ return it.rest; }) && m.lh.every(function(it){ return it.rest; }); }
  while(measures.length > 1 && empty(measures[0])) measures.shift();
  while(measures.length > 1 && empty(measures[measures.length-1])) measures.pop();
  return { grid: R.grid, meter: R.meter, barSlots: R.barSlots, measures: measures,
    rhEvents: R.events, lhEvents: L.events, events: R.events.concat(L.events),
    swing: R.swing, bpm: R.bpm, noBeatGrid: R.noBeatGrid, split: opts.split || 60 };
}

export { splitHands, buildPianoScore, PIANO_LO, PIANO_HI };
