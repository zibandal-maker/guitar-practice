/* 메인 스레드: 피아노 채보 워커 실행 (진행률, 취소, 멈춤 감지) */
var STALL_MS = 180000; /* 모델 내려받기·첫 조각이 느린 기기도 있어 넉넉히 */

/* samples16k: Float32Array, opts: { modelUrl?, prefer? } → { promise, cancel } */
function runPianoModel(samples16k, onProgress, opts){
  opts = opts || {};
  var w = new Worker(new URL('./piano.worker.js', import.meta.url), { type: 'module' });
  var done = false, timer = null, rejectFn = null;
  function arm(){ clearTimeout(timer); timer = setTimeout(function(){ finish(new Error('채보가 멈췄어요 (응답 없음). 다시 시도해 주세요.')); }, STALL_MS); }
  function finish(err, val, resolve){
    if(done) return; done = true; clearTimeout(timer);
    try{ w.terminate(); }catch(e){}
    if(err) rejectFn(err); else resolve(val);
  }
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
    w.postMessage({ cmd: 'run', samples: samples16k, modelUrl: opts.modelUrl, prefer: opts.prefer }, [samples16k.buffer]);
  });
  return { promise: promise, cancel: function(){ finish(new Error('cancelled')); } };
}

export { runPianoModel };
