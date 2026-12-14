/* 메인 스레드: 22.05kHz 모노 → Basic Pitch 워커 → 모델 출력(원자료). 취소 가능 */
/* GPU(WebGL)에서 실패하거나 한동안 진척이 없으면 CPU로 한 번 다시 돌린다. */
var STALL_MS = 90000;
function runPitchModel(samples, onProgress){
  var w = null, cancelled = false, timer = null;
  var modelUrl = new URL('models/basic-pitch/model.json', document.baseURI).href;
  var copy = samples.slice();   /* CPU 재시도용(원본은 워커로 넘어간다) */
  function stop(){ if(timer){ clearTimeout(timer); timer = null; } if(w){ w.terminate(); w = null; } }
  function attempt(buf, forceCpu){
    return new Promise(function(resolve, reject){
      var backend = null;
      function arm(){
        if(timer) clearTimeout(timer);
        timer = setTimeout(function(){ stop(); reject(Object.assign(new Error('진척이 없어 멈췄어요'), { backend: backend })); }, STALL_MS);
      }
      w = new Worker(new URL('./pitch.worker.js', import.meta.url), { type: 'module' });
      w.onmessage = function(ev){
        var m = ev.data || {};
        if(m.type === 'progress'){ backend = m.backend; arm(); onProgress && onProgress(m); }
        else if(m.type === 'done'){ stop(); resolve(m); }
        else if(m.type === 'error'){ stop(); reject(Object.assign(new Error(m.msg), { backend: backend })); }
      };
      w.onerror = function(err){ stop(); reject(Object.assign(new Error(err && err.message || 'worker error'), { backend: backend })); };
      arm();
      w.postMessage({ cmd: 'run', samples: buf, modelUrl: modelUrl, forceCpu: forceCpu }, [buf.buffer]);
    });
  }
  var promise = attempt(samples, false).catch(function(e){
    if(cancelled || e.backend !== 'webgl') throw e;
    onProgress && onProgress({ pct: 0, backend: 'cpu', retry: true });
    return attempt(copy, true);
  });
  return { promise: promise, cancel: function(){ cancelled = true; stop(); }, get cancelled(){ return cancelled; } };
}

export { runPitchModel };
