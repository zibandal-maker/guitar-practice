/* 고음질 피아노 분리 워커: BS-RoFormer(ONNX, WebGPU)로 4초 조각씩 분리해 피아노 파트만 모노로 돌려준다.
   조각 처리는 ./roformerCore.js. */
import * as ort from 'onnxruntime-web/webgpu';
import { fetchModelCached } from '../../stems/modelCache.js';
import { ROFORMER_MODEL, ROFORMER_STEMS } from './roformerModel.js';
import { separateStemMono } from './roformerCore.js';

function post(m, tr){ self.postMessage(m, tr || []); }
function postErr(err){ post({ type: 'error', msg: String(err && err.message || err) }); }
self.addEventListener('error', function(ev){ postErr(ev && (ev.error || ev.message)); });
self.addEventListener('unhandledrejection', function(ev){ postErr(ev && ev.reason); });

async function hasWebGPU(){
  try{ if(!self.navigator || !navigator.gpu) return false; return !!(await navigator.gpu.requestAdapter()); }
  catch(e){ return false; }
}
async function tensorData(t){
  if(t.location && t.location !== 'cpu' && t.getData) return await t.getData();
  return t.data;
}

async function run(d){
  var gpu = await hasWebGPU();
  /* 실제 모델은 WebGPU 전용으로 쓴다 (CPU로는 너무 느리고 메모리를 많이 씀). 시험용 모델만 CPU 허용 */
  if(!gpu && !d.allowWasm) throw new Error('GPU_REQUIRED');
  var model = d.modelUrl ? { id: 'roformer-test-' + d.modelUrl.length, size: 1e6, url: d.modelUrl } : ROFORMER_MODEL;
  var bytes = await fetchModelCached(model, function(done, total){
    post({ type: 'progress', phase: 'download', done: done, total: total || model.size });
  });
  post({ type: 'progress', phase: 'load', backend: gpu ? 'webgpu' : 'wasm' });
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  var sess = await ort.InferenceSession.create(bytes, {
    executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'],
    graphOptimizationLevel: 'disabled'
  });
  bytes = null;
  var inR = sess.inputNames.indexOf('spec_real') >= 0 ? 'spec_real' : sess.inputNames[0];
  var inI = sess.inputNames.indexOf('spec_imag') >= 0 ? 'spec_imag' : sess.inputNames[1];
  var outR = sess.outputNames.indexOf('out_spec_real') >= 0 ? 'out_spec_real' : sess.outputNames[0];
  var outI = sess.outputNames.indexOf('out_spec_imag') >= 0 ? 'out_spec_imag' : sess.outputNames[1];
  var stemIdx = ROFORMER_STEMS.indexOf(d.stem || 'piano');

  var t0 = Date.now(), backend = gpu ? 'webgpu' : 'wasm';
  var out = await separateStemMono(d.left, d.right, stemIdx, async function(real, imag, F, T){
    var res = await sess.run(Object.fromEntries([
      [inR, new ort.Tensor('float32', real, [1, 2, F, T])],
      [inI, new ort.Tensor('float32', imag, [1, 2, F, T])]]));
    return { re: await tensorData(res[outR]), im: await tensorData(res[outI]) };
  }, function(done, total){
    var el = (Date.now() - t0)/1000;
    post({ type: 'progress', phase: 'separate', done: done, total: total, etaSec: el/done*(total - done), backend: backend });
  });
  try{ await sess.release(); }catch(e){}
  post({ type: 'done', samples: out, sr: 44100, seconds: (Date.now() - t0)/1000, backend: backend }, [out.buffer]);
}

self.onmessage = function(ev){
  var d = ev.data || {};
  if(d.cmd === 'run') run(d).catch(postErr);
};
