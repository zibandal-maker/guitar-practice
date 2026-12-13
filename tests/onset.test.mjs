import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnsetDetector, sensitivityToThreshold } from '../src/lib/onsetDetector.js';
import { render } from './synth.mjs';

var SR = 48000;
function detect(audio, opts){
  var d = createOnsetDetector(SR, opts), out = [];
  for(var i=0;i<audio.length;i+=128){
    var ev = d.process(audio.subarray(i, i+128), i);
    if(ev) ev.forEach(function(x){ if(x.frame!=null) out.push(x.frame/SR); });
  }
  return out;
}

test('기타 피킹 어택을 3ms 안으로 검출, 중복 없음', function(){
  var times = [], t = 0.3;
  for(var i=0;i<20;i++){ times.push(t); t += 0.25 + (i%3)*0.05; }
  var audio = render(times.map(function(x,i){ return {t:x, kind:'pluck', amp: 0.4 + (i%4)*0.15}; }), t+1, SR, 4);
  var det = detect(audio, { threshold: sensitivityToThreshold(5) });
  assert.equal(det.length, times.length, 'count ' + det.length);
  det.forEach(function(d,i){ assert.ok(d - times[i] >= -0.001 && d - times[i] < 0.003, i + ': ' + (d-times[i])); });
});

test('여린 음은 민감도를 올리면 잡히고, 바닥 노이즈는 무시', function(){
  var times = [0.5, 1.0, 1.5];
  var audio = render(times.map(function(x){ return {t:x, kind:'pluck', amp: 0.06}; }), 2, SR, 8);
  assert.equal(detect(audio, { threshold: sensitivityToThreshold(9) }).length, 3);
  var silent = render([], 2, SR, 8);
  assert.equal(detect(silent, { threshold: sensitivityToThreshold(10) }).length, 0);
});

test('16분 빠른 스트로크(150BPM) 분리', function(){
  var times = []; for(var i=0;i<16;i++) times.push(0.3 + i*0.1);
  var audio = render(times.map(function(x){ return {t:x, kind:'snare', amp: 0.5}; }), 2.5, SR, 6);
  assert.equal(detect(audio, { threshold: sensitivityToThreshold(5) }).length, 16);
});
