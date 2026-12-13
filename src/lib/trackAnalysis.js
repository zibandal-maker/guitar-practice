/* 트랙(오디오 파일) → 박자 분석. 디코딩은 메인 스레드(Web Audio), 분석은 워커. */
import { analyzeSamples } from './beatAnalysis.js';

/* 압축 오디오 → 22.05kHz 모노 샘플 */
function decodeMono(arrayBuffer){
  return new Promise(function(resolve, reject){
    var Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    var ctx = null, closeAfter = false;
    try{ ctx = new Off(1, 1, 22050); }
    catch(e){
      try{ ctx = new (window.AudioContext || window.webkitAudioContext)(); closeAfter = true; }
      catch(e2){ reject(e2); return; }
    }
    function done(ab){
      try{
        var n = ab.length, ch = ab.numberOfChannels, out = new Float32Array(n);
        for(var c=0; c<ch; c++){
          var d = ab.getChannelData(c);
          for(var i=0; i<n; i++) out[i] += d[i] / ch;
        }
        if(closeAfter && ctx.close) ctx.close();
        resolve({ samples: out, sr: ab.sampleRate });
      }catch(err){ reject(err); }
    }
    function fail(err){ if(closeAfter && ctx.close) ctx.close(); reject(err || new Error("decode failed")); }
    /* decodeAudioData는 입력 버퍼를 떼어가므로 사본을 넘긴다 (원본은 재생용으로 유지) */
    var p = ctx.decodeAudioData(arrayBuffer.slice(0), done, fail);
    if(p && p.catch) p.catch(fail);
  });
}

function runInWorker(samples, sr, opts){
  return new Promise(function(resolve, reject){
    var w;
    try{ w = new Worker(new URL('./beatAnalysis.worker.js', import.meta.url), { type: 'module' }); }
    catch(e){ reject(e); return; }
    w.onmessage = function(ev){
      w.terminate();
      if(ev.data && ev.data.ok) resolve(ev.data.analysis);
      else reject(new Error((ev.data && ev.data.error) || "analysis failed"));
    };
    w.onerror = function(err){ w.terminate(); reject(err); };
    w.postMessage({ samples: samples, sr: sr, opts: opts || {} }, [samples.buffer]);
  });
}

/* arrayBuffer(재생용 원본) → analysis. opts: {bpmHint, meter} */
function analyzeTrackBuffer(arrayBuffer, opts){
  return decodeMono(arrayBuffer).then(function(dec){
    var copy = new Float32Array(dec.samples); /* 워커 실패 시 메인에서 재사용 */
    return runInWorker(dec.samples, dec.sr, opts).catch(function(){
      return new Promise(function(res){
        setTimeout(function(){ res(analyzeSamples(copy, dec.sr, opts).analysis); }, 0);
      });
    });
  });
}

export { analyzeTrackBuffer, decodeMono };
