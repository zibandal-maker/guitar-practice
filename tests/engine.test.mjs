import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPluck, stringFretFreq } from '../src/lib/pluck.js';
import { swingBeats, soloSchedule, generate12BarSolo, GEN_POOL, chordTargets } from '../src/lib/soloEngine.js';
import { seededRandom } from '../src/lib/audioEngine.js';
import { OPEN_MIDI } from '../src/lib/pluck.js';

/* 자기상관 + 포물선 보간으로 기음 추정 */
function estimatePitch(x, sr, fmin, fmax){
  var minLag = Math.floor(sr / fmax), maxLag = Math.ceil(sr / fmin);
  var best = -1, bestV = -Infinity, vals = [];
  for(var lag = minLag; lag <= maxLag; lag++){
    var s = 0; for(var i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag];
    vals[lag] = s; if(s > bestV){ bestV = s; best = lag; }
  }
  var a = vals[best - 1] || bestV, c = vals[best + 1] || bestV;
  var shift = (a - c) / (2 * (a - 2 * bestV + c) || 1);
  return sr / (best + shift);
}

test('줄 소리 합성: 6번줄 개방현부터 1번줄 17프렛까지 음정 오차 4센트 이내', function(){
  var sr = 44100;
  [[0,0],[1,5],[2,7],[3,5],[4,8],[5,5],[5,12],[5,17]].forEach(function(sf){
    var f = stringFretFreq(sf[0], sf[1]);
    var y = renderPluck({ sampleRate: sr, freq: f, seconds: 0.8 });
    var seg = y.subarray(Math.floor(sr*0.15), Math.floor(sr*0.55));
    var est = estimatePitch(seg, sr, f*0.8, f*1.25);
    var cents = 1200 * Math.log2(est / f);
    assert.ok(Math.abs(cents) < 4, sf.join('/') + ' ' + f.toFixed(2) + 'Hz → ' + est.toFixed(2) + ' (' + cents.toFixed(1) + '¢)');
  });
});

test('줄 소리 합성: 값이 유한하고, 줄어들며, 뮤트는 금방 사라짐', function(){
  var sr = 48000, f = 196;
  var y = renderPluck({ sampleRate: sr, freq: f, seconds: 2 });
  var rms = function(a, b){ var s = 0; for(var i = a; i < b; i++) s += y[i]*y[i]; return Math.sqrt(s/(b-a)); };
  for(var i = 0; i < y.length; i++) assert.ok(Number.isFinite(y[i]));
  var early = rms(0, sr*0.2), late = rms(sr*1.5, sr*1.9);
  assert.ok(early > 0.05, 'early ' + early);
  assert.ok(late < early * 0.5, 'decays ' + late + ' vs ' + early);
  var m = renderPluck({ sampleRate: sr, freq: f, seconds: 0.4, damp: true });
  var s = 0; for(var j = Math.floor(sr*0.2); j < Math.floor(sr*0.3); j++) s += m[j]*m[j];
  assert.ok(Math.sqrt(s/(sr*0.1)) < 0.01, 'muted note dies fast');
});

test('스윙 시간: 8분 뒷박은 박의 2/3, 스트레이트는 그대로', function(){
  assert.equal(swingBeats(2, false), 0.5);
  assert.ok(Math.abs(swingBeats(2, true) - 2/3) < 1e-9);
  assert.equal(swingBeats(4, true), 1);
  assert.equal(swingBeats(16, true), 4);
});

test('솔로 일정: 한 바퀴 = 정확히 48박(루프 사이 빈 박 없음), call&response는 3-4·7-8·11-12마디만 무음', function(){
  var g = generate12BarSolo({ seed: 42 });
  var flat = []; g.bars.forEach(function(bar, b){ bar.forEach(function(n){ flat.push(Object.assign({}, n, { bar: b })); }); });
  var sc = soloSchedule(flat, { bpm: 120, style: 'shuffle', callResp: true });
  assert.equal(sc.beats, 48);
  assert.ok(Math.abs(sc.length - 24) < 1e-9);
  sc.events.forEach(function(ev){
    var bar = flat[ev.i].bar;
    var shouldMute = [2,3,6,7,10,11].indexOf(bar) >= 0;
    assert.equal(ev.muted, shouldMute, 'bar ' + (bar+1));
  });
  /* 시작 시각은 단조 증가 */
  for(var i = 1; i < sc.events.length; i++) assert.ok(sc.events[i].t > sc.events[i-1].t);
});

test('솔로 생성기: 마디마다 16분 16칸, 강박은 코드톤, 해머·풀오프는 같은 줄, 벤딩 목표는 음계 안', function(){
  var scale = { 0:1, 3:1, 5:1, 7:1, 10:1 };
  for(var seed = 1; seed <= 60; seed++){
    var g = generate12BarSolo({ seed: seed * 7919 });
    assert.equal(g.bars.length, 12);
    var prev = null;
    g.bars.forEach(function(bar, b){
      var sum = bar.reduce(function(a, n){ return a + n.d; }, 0);
      assert.equal(sum, 16, 'seed ' + seed + ' bar ' + (b+1));
      var pos = 0, tg = chordTargets(g.chords[b]);
      bar.forEach(function(n){
        if(!n.rest){
          var midi = OPEN_MIDI[n.s] + n.f, pc = (midi - 45) % 12;
          if(pos === 0 || pos === 8) assert.ok(tg[pc], 'strong beat chord tone seed ' + seed + ' bar ' + (b+1) + ' pc ' + pc);
          if(n.art === 'h' || n.art === 'p'){
            assert.ok(prev && prev.s === n.s, 'legato on same string');
            assert.equal(n.art === 'h', n.f > prev.f);
          }
          if(n.art === 'b') assert.ok(scale[(pc + 2) % 12], 'bend target in scale');
          prev = n;
        }
        pos += n.d;
      });
    });
    var last = g.bars[11].filter(function(n){ return !n.rest; }).pop();
    if(last) assert.equal((OPEN_MIDI[last.s] + last.f - 45) % 12, 7, 'ends on the 5th');
  }
});

test('솔로 생성기: 같은 시드는 같은 결과, 다른 시드는 다른 결과', function(){
  var a = JSON.stringify(generate12BarSolo({ seed: 5 }).bars);
  var b = JSON.stringify(generate12BarSolo({ seed: 5 }).bars);
  var c = JSON.stringify(generate12BarSolo({ seed: 6 }).bars);
  assert.equal(a, b); assert.notEqual(a, c);
  var r = seededRandom(1), s = 0; for(var i = 0; i < 10000; i++) s += r();
  assert.ok(Math.abs(s/10000 - 0.5) < 0.02);
});
