/* 메인 스레드: 22.05kHz 모노 → Basic Pitch 워커 → 모델 출력(원자료). 취소 가능 */
function runPitchModel(samples, onProgress){
  var w = null, cancelled = false;
  var modelUrl = new URL('models/basic-pitch/model.json', document.baseURI).href;
  var promise = new Promise(function(resolve, reject){
    w = new Worker(new URL('./pitch.worker.js', import.meta.url), { type: 'module' });
    w.onmessage = function(ev){
      var m = ev.data || {};
      if(m.type === 'progress'){ onProgress && onProgress(m); }
      else if(m.type === 'done'){ w.terminate(); w = null; resolve(m); }
      else if(m.type === 'error'){ w.terminate(); w = null; reject(new Error(m.msg)); }
    };
    w.onerror = function(err){ if(w){ w.terminate(); w = null; } reject(new Error(err && err.message || 'worker error')); };
    w.postMessage({ cmd: 'run', samples: samples, modelUrl: modelUrl }, [samples.buffer]);
  });
  return { promise: promise, cancel: function(){ cancelled = true; if(w){ w.terminate(); w = null; } }, get cancelled(){ return cancelled; } };
}

export { runPitchModel };
