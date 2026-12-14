/* 메인 스레드: 고음질 피아노 분리 워커 실행 → 피아노 파트 모노(44.1kHz) */
var STALL_MS = 240000;

function webgpuAvailable(){ return typeof navigator !== 'undefined' && !!navigator.gpu; }

/* left/right: 44.1kHz Float32Array (넘기면 원본은 못 씀). opts: { modelUrl?, allowWasm? } → { promise, cancel } */
function runRoformerPiano(left, right, onProgress, opts){
  opts = opts || {};
  var w = new Worker(new URL('./roformer.worker.js', import.meta.url), { type: 'module' });
  var done = false, timer = null, rejectFn = null;
  function finish(err, val, resolve){
    if(done) return; done = true; clearTimeout(timer);
    try{ w.terminate(); }catch(e){}
    if(err) rejectFn(err); else resolve(val);
  }
  function arm(){ clearTimeout(timer); timer = setTimeout(function(){ finish(new Error('고음질 분리가 멈췄어요 (응답 없음). 다시 시도해 주세요.')); }, STALL_MS); }
  var promise = new Promise(function(resolve, reject){
    rejectFn = reject;
    w.onmessage = function(ev){
      var m = ev.data || {};
      if(m.type === 'progress'){ arm(); onProgress && onProgress(m); }
      else if(m.type === 'done') finish(null, m, resolve);
      else if(m.type === 'error') finish(new Error(m.msg));
    };
    w.onerror = function(ev){ finish(new Error((ev && ev.message) || '워커 오류')); };
    arm();
    w.postMessage({ cmd: 'run', left: left, right: right, stem: 'piano', modelUrl: opts.modelUrl, allowWasm: !!opts.allowWasm }, [left.buffer, right.buffer]);
  });
  return { promise: promise, cancel: function(){ finish(new Error('cancelled')); } };
}

export { runRoformerPiano, webgpuAvailable };
