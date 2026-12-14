/* 메인 스레드 쪽: 곡 디코딩(44.1k 스테레오) → 분리 워커 실행 → IndexedDB 저장 */
import { idbPutStems } from '../storage.js';
import { STEM_NAMES } from './dsp.js';

function decodeStereo44k(arrayBuffer){
  return new Promise(function(resolve, reject){
    var Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    var ctx;
    try{ ctx = new Off(2, 1, 44100); }catch(e){ reject(e); return; }
    function done(ab){
      var L = new Float32Array(ab.getChannelData(0));
      var R = ab.numberOfChannels > 1 ? new Float32Array(ab.getChannelData(1)) : new Float32Array(L);
      resolve({ left: L, right: R, sr: ab.sampleRate });
    }
    var p = ctx.decodeAudioData(arrayBuffer.slice(0), done, function(err){ reject(err || new Error("decode failed")); });
    if(p && p.catch) p.catch(reject);
  });
}

/* 휴대폰/저메모리 기기 판단: 모델 실행에 1GB 이상 필요 */
function deviceWarning(){
  var nav = typeof navigator !== 'undefined' ? navigator : {};
  var mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '') ||
    (nav.maxTouchPoints > 1 && /Macintosh/.test(nav.userAgent || '') && typeof window !== 'undefined' && window.innerWidth < 1100);
  var mem = nav.deviceMemory; /* Chrome만 제공, GB */
  if(mem && mem < 4) return "이 기기는 메모리가 " + mem + "GB로 보고되어, 분리 중 브라우저가 멈추거나 탭이 닫힐 수 있어요. PC에서 하는 걸 권해요.";
  if(mobile) return "휴대폰·태블릿에서는 메모리가 부족해 분리 중 탭이 닫히거나 아주 오래 걸릴 수 있어요. PC에서 하는 걸 권해요.";
  return null;
}

/* 분리 작업 시작. 반환: { cancel() , promise } */
function startSeparation(trackId, arrayBuffer, onProgress, opts){
  opts = opts || {};
  var worker = null, cancelled = false;
  var promise = decodeStereo44k(arrayBuffer).then(function(dec){
    if(cancelled) throw new Error("cancelled");
    onProgress && onProgress({ phase:'decoded', seconds: dec.left.length/44100 });
    return new Promise(function(resolve, reject){
      worker = new Worker(new URL('./separate.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = function(ev){
        var m = ev.data || {};
        if(m.type === 'progress' || m.type === 'log'){ onProgress && onProgress(m); }
        else if(m.type === 'done'){ worker.terminate(); worker = null; resolve(m); }
        else if(m.type === 'error'){ worker.terminate(); worker = null; reject(new Error(m.msg)); }
      };
      worker.onerror = function(err){ if(worker){ worker.terminate(); worker = null; } reject(new Error(err && err.message || "worker error")); };
      worker.postMessage({ cmd:'run', left: dec.left, right: dec.right, prefer: opts.prefer || 'auto' }, [dec.left.buffer, dec.right.buffer]);
    });
  }).then(function(m){
    var rec = { id: trackId, sr: m.sr, length: m.length, names: STEM_NAMES.slice(), stems: m.stems,
      model: m.model, backend: m.backend, seconds: m.seconds, createdAt: Date.now() };
    return idbPutStems(rec).then(function(){ return rec; }, function(){ rec.unsaved = true; return rec; });
  });
  return {
    promise: promise,
    cancel: function(){ cancelled = true; if(worker){ worker.terminate(); worker = null; } }
  };
}

export { startSeparation, deviceWarning, decodeStereo44k };

/* 진행 중인 분리 작업 목록 (화면 탭을 옮겨도 작업과 진행률이 유지되도록 모듈 단위로 보관) */
var jobs = {}, subs = [];
function notify(){ subs.forEach(function(f){ try{ f(); }catch(e){} }); }
function subscribeJobs(f){ subs.push(f); return function(){ subs = subs.filter(function(x){ return x !== f; }); }; }
function getJob(id){ return jobs[id] || null; }
function runJob(trackId, getBuffer, opts, onDone){
  if(jobs[trackId] && jobs[trackId].state === 'run') return jobs[trackId];
  var job = { state: 'run', phase: 'prep', progress: null, startedAt: Date.now(), log: [] };
  jobs[trackId] = job; notify();
  var handle = null;
  job.cancel = function(){ if(handle) handle.cancel(); job.state = 'cancelled'; delete jobs[trackId]; notify(); };
  getBuffer(trackId).then(function(buf){
    if(job.state !== 'run') return;
    handle = startSeparation(trackId, buf, function(m){
      if(m.type === 'log'){ job.log.push(m.msg); }
      else{ job.phase = m.phase; job.progress = m; }
      notify();
    }, opts);
    return handle.promise.then(function(rec){
      if(job.state !== 'run') return;
      job.state = 'done'; delete jobs[trackId]; notify();
      onDone && onDone(rec);
    });
  }).catch(function(err){
    if(job.state !== 'run') return;
    job.state = 'err'; job.error = String(err && err.message || err); notify();
  });
  return job;
}
function clearJob(id){ delete jobs[id]; notify(); }

export { subscribeJobs, getJob, runJob, clearJob };
