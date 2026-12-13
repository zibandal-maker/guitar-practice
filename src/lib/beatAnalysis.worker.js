/* 박자 분석 워커: 메인 스레드(화면)를 멈추지 않도록 분석을 여기서 돌린다 */
import { analyzeSamples } from './beatAnalysis.js';

self.onmessage = function(ev){
  var d = ev.data || {};
  try{
    var r = analyzeSamples(d.samples, d.sr, d.opts || {});
    self.postMessage({ ok: true, analysis: r.analysis });
  }catch(err){
    self.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
};
