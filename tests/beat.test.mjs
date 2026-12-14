import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSamples, nearestGrid, beatPosAt, timeAtBeatPos, barBeatOf, summarizeHits, practiceGuide, countPattern } from '../src/lib/beatAnalysis.js';
import { render, beatTimes, rockGroove } from './synth.mjs';

var SR = 22050;

/* 실제 박 각각에 대해 ±tol 안에 추정 박이 있는 비율 */
function matchRate(truth, est, tol){
  var ok = 0, errs = [];
  truth.forEach(function(t){
    var best = Infinity;
    for(var i=0;i<est.length;i++){ var d = est[i]-t; if(Math.abs(d) < Math.abs(best)) best = d; }
    if(Math.abs(best) <= tol){ ok++; errs.push(best); }
  });
  return { rate: ok/truth.length, meanErrMs: errs.length? errs.reduce((a,b)=>a+b,0)/errs.length*1000 : NaN };
}

test('일정한 97 BPM 록 그루브: 템포·박 위치·1박', function(){
  var dur = 30, truth = beatTimes(dur, function(){ return 97; }, 0.7);
  var audio = render(rockGroove(truth), dur, SR, 7);
  var t0 = Date.now();
  var an = analyzeSamples(audio, SR).analysis;
  var ms = Date.now() - t0;
  console.log('  97bpm →', an.bpm, 'bpm, beats', an.beats.length, '/', truth.length, 'downbeat', an.downbeat, 'sub', an.sub, 'conf', an.confidence, ms+'ms');
  assert.ok(Math.abs(an.bpm - 97) < 1.5, 'bpm ' + an.bpm);
  var m = matchRate(truth, an.beats, 0.02);
  console.log('  match ±20ms', m);
  assert.ok(m.rate > 0.9, 'match ' + m.rate);
  assert.ok(Math.abs(m.meanErrMs) < 10, 'bias ' + m.meanErrMs);
  /* 1박: 추정 다운비트 박이 실제 4의 배수 박이어야 함 */
  var first = an.beats[an.downbeat];
  var idx = truth.findIndex(function(t){ return Math.abs(t-first) < 0.03; });
  assert.equal(idx % 4, 0, 'downbeat idx ' + idx);
  assert.equal(an.sub, 2, '8분 하이햇 → 8분으로 세기');
  assert.equal(an.swing, false);
});

test('템포가 100 → 115 BPM으로 빨라지는 라이브 녹음 추종', function(){
  var dur = 40, truth = beatTimes(dur, function(t){ return 100 + 15*t/dur; }, 0.5);
  var audio = render(rockGroove(truth), dur, SR, 3);
  var an = analyzeSamples(audio, SR).analysis;
  var m = matchRate(truth, an.beats, 0.03);
  console.log('  drift →', an.bpm, 'bpm', an.tempoMin+'~'+an.tempoMax, 'sd%', an.tempoSdPct, m);
  assert.ok(m.rate > 0.85, 'match ' + m.rate);
  assert.ok(an.tempoMax - an.tempoMin >= 8, 'range');
});

test('셔플(스윙) 90 BPM 감지', function(){
  var dur = 30, truth = beatTimes(dur, function(){ return 90; }, 0.5), hits = [];
  truth.forEach(function(t,i){
    var L = 60/90;
    hits.push({t:t, kind: i%2===0?'kick':'snare'});
    hits.push({t:t, kind:'hat', amp:0.7});
    hits.push({t:t+L*2/3, kind:'hat', amp:0.7});
  });
  var an = analyzeSamples(render(hits, dur, SR, 11), SR).analysis;
  console.log('  shuffle →', an.bpm, 'swing', an.swing, 'sub', an.sub);
  assert.ok(Math.abs(an.bpm - 90) < 2, 'bpm ' + an.bpm);
  assert.equal(an.swing, true);
});

test('16분 펑크 100 BPM → 16분으로 세기', function(){
  var dur = 30, truth = beatTimes(dur, function(){ return 100; }, 0.5), hits = [];
  truth.forEach(function(t,i){
    var L = 0.6;
    hits.push({t:t, kind: i%2===0?'kick':'snare'});
    for(var k=0;k<4;k++) hits.push({t:t+L*k/4, kind:'hat', amp:0.6});
  });
  var an = analyzeSamples(render(hits, dur, SR, 5), SR).analysis;
  console.log('  16th →', an.bpm, 'sub', an.sub);
  assert.ok(Math.abs(an.bpm - 100) < 2, 'bpm ' + an.bpm);
  assert.equal(an.sub, 4);
});

test('어쿠스틱 기타 스트로크(드럼 없음) 76 BPM', function(){
  var dur = 30, truth = beatTimes(dur, function(){ return 76; }, 1.0), hits = [];
  truth.forEach(function(t,i){ hits.push({t:t, kind:'pluck', amp: i%4===0?1.2:0.9}); hits.push({t:t+60/76/2, kind:'pluck', amp:0.5}); });
  var an = analyzeSamples(render(hits, dur, SR, 9), SR).analysis;
  var m = matchRate(truth, an.beats, 0.03);
  console.log('  guitar →', an.bpm, m, 'conf', an.confidence);
  assert.ok(Math.abs(an.bpm - 76) < 1.5, 'bpm ' + an.bpm);
  assert.ok(m.rate > 0.85);
});

test('bpmHint로 ×2 보정', function(){
  var dur = 20, truth = beatTimes(dur, function(){ return 97; }, 0.7);
  var audio = render(rockGroove(truth), dur, SR, 7);
  var an = analyzeSamples(audio, SR, { bpmHint: 194 }).analysis;
  assert.ok(Math.abs(an.bpm - 194) < 4, 'bpm ' + an.bpm);
});

test('격자 유틸: 위치·가장 가까운 격자·마디/박', function(){
  var beats = [1, 1.5, 2, 2.5, 3];
  assert.equal(beatPosAt(beats, 1.75), 1.5);
  assert.equal(timeAtBeatPos(beats, 2.5), 2.25);
  var g = nearestGrid(beats, 1.78, 2);
  assert.equal(g.gridT, 1.75); assert.ok(Math.abs(g.errSec - 0.03) < 1e-9); assert.equal(g.beatIdx, 1); assert.equal(g.subIdx, 1);
  var g2 = nearestGrid(beats, 1.98, 1);
  assert.equal(g2.gridT, 2); assert.equal(g2.beatIdx, 2); assert.equal(g2.subIdx, 0);
  /* 마지막 비트 뒤 외삽 */
  assert.equal(timeAtBeatPos(beats, 5), 3.5);
  assert.deepEqual(barBeatOf(5, 1, 4), { bar: 2, beat: 1 });
  assert.deepEqual(barBeatOf(0, 1, 4), { bar: 0, beat: 4 });
});

test('타이밍 요약과 조언', function(){
  var late = []; for(var i=0;i<16;i++) late.push({errMs: 30 + (i%3)*4, beatInBar: (i%4)+1});
  var s = summarizeHits(late, 4);
  assert.equal(s.n, 16); assert.ok(s.meanMs > 25); assert.match(s.advice, /늦습니다/);
  var good = []; for(i=0;i<16;i++) good.push({errMs: (i%5)-2, beatInBar: 1});
  assert.match(summarizeHits(good, 4).advice, /정확/);
  assert.equal(summarizeHits([], 4), null);
  var g = practiceGuide({ bpm: 128, meter: 4, sub: 4, swing: false, tempoSdPct: 1, confidence: 'high' });
  assert.equal(g.startPct, 50); assert.equal(g.startBpm, 64);
  assert.equal(countPattern(4, 2, false), '1 &  2 &  3 &  4 &');
});

test('포 온 더 플로어 128 BPM(매 박 킥 + 오프비트 하이햇)은 절반으로 잘못 줄이지 않음', function(){
  var dur = 30, truth = beatTimes(dur, function(){ return 128; }, 0.5), hits = [];
  var L = 60/128;
  truth.forEach(function(t,i){ hits.push({t:t, kind:'kick'}); if(i%2) hits.push({t:t, kind:'snare', amp:0.8}); hits.push({t:t+L/2, kind:'hat', amp:0.7}); });
  var an = analyzeSamples(render(hits, dur, SR, 21), SR).analysis;
  console.log('  4otf →', an.bpm, 'sub', an.sub);
  assert.ok(Math.abs(an.bpm - 128) < 2, 'bpm ' + an.bpm);
});

test('4분 길이 곡 분석 시간', function(){
  var dur = 240, truth = beatTimes(dur, function(){ return 118; }, 0.5);
  var audio = render(rockGroove(truth), dur, SR, 2);
  var t0 = Date.now();
  var an = analyzeSamples(audio, SR).analysis;
  var ms = Date.now() - t0;
  console.log('  240s →', an.bpm, 'bpm', ms + 'ms');
  assert.ok(Math.abs(an.bpm - 118) < 1.5);
  assert.ok(ms < 5000, ms + 'ms');
});
