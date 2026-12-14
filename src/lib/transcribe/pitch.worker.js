/* 악보 추출 워커: Spotify Basic Pitch(Apache-2.0, tf.js)로 22.05kHz 모노 → 프레임/온셋/윤곽 확률.
   음표 만들기(임계값 적용)는 메인에서 하므로, 임계값을 바꿔도 모델을 다시 돌리지 않는다. */
import * as tf from '@tensorflow/tfjs';
import { BasicPitch } from '@spotify/basic-pitch/esm/inference.js';

async function pickBackend(){
  var order = (typeof OffscreenCanvas !== 'undefined') ? ['webgl', 'cpu'] : ['cpu'];
  for(var i=0; i<order.length; i++){
    try{ if(await tf.setBackend(order[i])){ await tf.ready(); return order[i]; } }catch(e){}
  }
  return tf.getBackend();
}

function flat(rows, out, off){
  for(var i=0; i<rows.length; i++) out.set(rows[i], off + i*rows[i].length);
}

self.onmessage = async function(ev){
  var d = ev.data || {};
  if(d.cmd !== 'run') return;
  try{
    var backend = await pickBackend();
    var bp = new BasicPitch(d.modelUrl);
    var F = [], O = [], C = [];
    await bp.evaluateModel(d.samples, function(f, o, c){
      F = F.concat(f); O = O.concat(o); C = C.concat(c);
    }, function(p){ self.postMessage({ type:'progress', pct: p, backend: backend }); });
    var n = F.length, nb = n ? F[0].length : 88, nc = n ? C[0].length : 264;
    var fa = new Float32Array(n*nb), oa = new Float32Array(n*nb), ca = new Float32Array(n*nc);
    flat(F, fa, 0); flat(O, oa, 0); flat(C, ca, 0);
    self.postMessage({ type:'done', n: n, nb: nb, nc: nc, frames: fa, onsets: oa, contours: ca, backend: backend },
      [fa.buffer, oa.buffer, ca.buffer]);
  }catch(err){
    self.postMessage({ type:'error', msg: String(err && err.message || err) });
  }
};
