/* 피아노 채보 워커: ByteDance 피아노 채보 모델(ONNX)을 onnxruntime-web으로 실행.
   입력: 16kHz 모노 Float32. 10초 조각(5초씩 겹침)으로 돌리고 가운데 부분만 이어 붙여
   프레임별 회귀 출력(onset/offset/frame/velocity, 페달)을 메인 스레드로 넘긴다.
   후처리(음표 만들기)는 민감도를 바로 바꿀 수 있게 메인 스레드에서 한다. */
import * as ort from 'onnxruntime-web/webgpu';
import { fetchModelCached } from '../stems/modelCache.js';
import { PIANO_MODEL } from './pianoModel.js';
import { enframe, deframe, SEG_SAMPLES, SEG_FRAMES, KEYS } from './pianoPost.js';

function post(m, tr){ self.postMessage(m, tr || []); }
function postErr(err){ post({ type: 'error', msg: String(err && err.message || err) }); }
self.addEventListener('error', function(ev){ postErr(ev && (ev.error || ev.message)); });
self.addEventListener('unhandledrejection', function(ev){ postErr(ev && ev.reason); });

async function hasWebGPU(){
  try{ if(!self.navigator || !navigator.gpu) return false; return !!(await navigator.gpu.requestAdapter()); }
  catch(e){ return false; }
}

async function createSession(d){
  var model = d.modelUrl ? { id: 'piano-test-' + d.modelUrl.length, size: 1e6, url: d.modelUrl } : PIANO_MODEL;
  var bytes = await fetchModelCached(model, function(done, total){
    post({ type: 'progress', phase: 'download', done: done, total: total || model.size });
  });
  var order = (d.prefer !== 'wasm' && await hasWebGPU()) ? ['webgpu', 'wasm'] : ['wasm'];
  var lastErr = null;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  for(var i = 0; i < order.length; i++){
    try{
      post({ type: 'progress', phase: 'load', backend: order[i] });
      /* 이 변환본은 그래프 최적화(MatMul+BatchNorm 합치기)를 켜면 결과가 틀어진다고 알려져 있어 끈다 */
      var sess = await ort.InferenceSession.create(bytes, {
        executionProviders: order[i] === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'],
        graphOptimizationLevel: 'disabled'
      });
      return { sess: sess, backend: order[i] };
    }catch(err){ lastErr = err; post({ type: 'log', msg: order[i] + ' 실패: ' + (err && err.message || err) }); }
  }
  throw lastErr || new Error('모델을 열지 못했어요');
}

/* 출력 이름 → 역할. 알려진 이름: reg_onset, reg_offset, frame, velocity (+ 페달) */
function mapOutputs(names){
  var m = {};
  names.forEach(function(n){
    var l = n.toLowerCase(), ped = l.indexOf('pedal') >= 0;
    if(ped){
      if(l.indexOf('frame') >= 0) m.pedalFrame = n;
      else if(l.indexOf('offset') >= 0) m.regPedalOffset = n;
      else if(l.indexOf('onset') >= 0) m.regPedalOnset = n;
    }else if(l.indexOf('onset') >= 0) m.regOnset = n;
    else if(l.indexOf('offset') >= 0) m.regOffset = n;
    else if(l.indexOf('velocity') >= 0) m.velocity = n;
    else if(l.indexOf('frame') >= 0) m.frame = n;
  });
  if(!(m.regOnset && m.regOffset && m.frame && m.velocity)){
    if(names.length < 4) throw new Error('모델 출력 형식이 예상과 달라요: ' + names.join(', '));
    m = { regOnset: names[0], regOffset: names[1], frame: names[2], velocity: names[3] };
  }
  return m;
}

async function tensorData(t){
  if(t.location && t.location !== 'cpu' && t.getData) return await t.getData();
  return t.data;
}

async function run(d){
  var s = await createSession(d);
  var inName = s.sess.inputNames[0], map = mapOutputs(s.sess.outputNames);
  var roles = ['regOnset', 'regOffset', 'frame', 'velocity', 'pedalFrame', 'regPedalOffset'].filter(function(k){ return map[k]; });
  var segs = enframe(d.samples), per = {}, t0 = Date.now();
  roles.forEach(function(k){ per[k] = []; });
  for(var i = 0; i < segs.length; i++){
    if(self.__cancel) return;
    var res = await s.sess.run(Object.fromEntries([[inName, new ort.Tensor('float32', segs[i], [1, SEG_SAMPLES])]]));
    for(var j = 0; j < roles.length; j++){
      var k = roles[j], data = await tensorData(res[map[k]]);
      var C = (k === 'pedalFrame' || k === 'regPedalOffset') ? 1 : KEYS;
      if(data.length < SEG_FRAMES*C) throw new Error('모델 출력 길이가 예상과 달라요 (' + k + ': ' + data.length + ')');
      per[k].push(new Float32Array(data.subarray ? data.subarray(0, SEG_FRAMES*C) : data.slice(0, SEG_FRAMES*C)));
    }
    var el = (Date.now() - t0) / 1000;
    post({ type: 'progress', phase: 'run', done: i + 1, total: segs.length, etaSec: el / (i + 1) * (segs.length - i - 1), backend: s.backend });
  }
  try{ await s.sess.release(); }catch(e){}
  var out = {}, tr = [];
  roles.forEach(function(k){
    out[k] = deframe(per[k], (k === 'pedalFrame' || k === 'regPedalOffset') ? 1 : KEYS);
    tr.push(out[k].buffer);
  });
  /* 오디오 길이에 맞게 자름 (패딩 부분 제외) */
  var frames = Math.min(out.frame.length / KEYS, Math.ceil(d.samples.length / 160) + 1);
  post({ type: 'done', frames: frames, raw: out, backend: s.backend, seconds: (Date.now() - t0) / 1000 }, tr);
}

self.onmessage = function(ev){
  var d = ev.data || {};
  if(d.cmd === 'run') run(d).catch(postErr);
  if(d.cmd === 'cancel') self.__cancel = true;
};
