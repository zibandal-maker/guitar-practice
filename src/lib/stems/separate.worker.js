/* 파트 분리 워커: htdemucs_6s(ONNX)를 onnxruntime-web으로 실행.
   WebGPU 가능하면 WebGPU 전용 모델, 아니면 WASM(CPU)용 fp16 가중치 모델.
   모델 파일은 Cache Storage에 저장해 다음부터는 내려받지 않는다. */
import * as ort from 'onnxruntime-web/webgpu';
import { STEM_NAMES, SEG } from './dsp.js';
import { separateCore } from './separateCore.js';
import { MODELS, fetchModelCached } from './modelCache.js';

function post(m, tr){ self.postMessage(m, tr || []); }

async function hasWebGPU(){
  try{
    if(!self.navigator || !navigator.gpu) return false;
    var ad = await navigator.gpu.requestAdapter();
    return !!ad;
  }catch(e){ return false; }
}

async function createSession(prefer){
  var useGpu = prefer !== 'wasm' && await hasWebGPU();
  var order = useGpu ? ['webgpu', 'wasm'] : ['wasm'];
  var lastErr = null;
  for(var k=0; k<order.length; k++){
    var backend = order[k], model = MODELS[backend];
    try{
      var bytes = await fetchModelCached(model, function(done, total){
        post({ type:'progress', phase:'download', done:done, total:total || model.size, backend:backend });
      });
      post({ type:'progress', phase:'load', backend:backend });
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
      var sess = await ort.InferenceSession.create(bytes, {
        executionProviders: [backend],
        graphOptimizationLevel: 'all'
      });
      return { sess: sess, backend: backend };
    }catch(err){
      lastErr = err;
      post({ type:'log', msg: backend + ' 실패: ' + (err && err.message || err) });
    }
  }
  throw lastErr || new Error('세션 생성 실패');
}

async function run(d){
  var s = await createSession(d.prefer);
  var r = await separateCore(d.left, d.right, async function(input){
    var res = await s.sess.run({ mix: new ort.Tensor('float32', input, [1, 2, SEG]) });
    var outT = res.stems || res[s.sess.outputNames[0]];
    var data = outT.data;
    if(outT.location && outT.location !== 'cpu' && outT.getData) data = await outT.getData();
    return data;
  }, function(p){
    post({ type:'progress', phase:'separate', done:p.done, total:p.total, etaSec:p.etaSec, backend:s.backend });
  });
  try{ await s.sess.release(); }catch(e){}
  var tr = [];
  STEM_NAMES.forEach(function(name){ tr.push(r.stems[name][0].buffer, r.stems[name][1].buffer); });
  post({ type:'done', sr: r.sr, length: r.length, stems: r.stems, backend: s.backend, model: MODELS[s.backend].id, seconds: r.seconds }, tr);
}

self.onmessage = function(ev){
  var d = ev.data || {};
  if(d.cmd === 'run'){
    run(d).catch(function(err){ post({ type:'error', msg: String(err && err.message || err) }); });
  }
};
