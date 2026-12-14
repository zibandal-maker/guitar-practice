/* ========================================================================
   스케줄러용 타이머 — 메인 스레드 setTimeout 대신 Web Worker 안의 setInterval로 깨운다.
   이유: 화면이 무거운 렌더(악보·분석)를 하거나 탭이 뒤로 가면 메인 스레드 타이머가
   수백 ms~1초씩 늦어져, look-ahead(100ms)를 넘기는 순간 클릭·드럼이 빠지거나 몰려 나왔다.
   워커 타이머는 그런 지연을 거의 받지 않는다. 워커를 못 쓰는 환경이면 setTimeout으로 대체.
   사용: var t = createTicker(25, fn); t.start(); t.stop();
   ======================================================================== */

var WORKER_SRC =
  "var id=null;" +
  "onmessage=function(e){" +
  " if(e.data&&e.data.cmd==='start'){ if(id) clearInterval(id); id=setInterval(function(){postMessage(0);}, e.data.ms); }" +
  " else if(e.data&&e.data.cmd==='stop'){ if(id) clearInterval(id); id=null; }" +
  "};";

var shared = null;          /* 워커 하나를 여러 스케줄러가 같이 쓴다 */
var subs = [];
var workerFailed = false;

function ensureWorker(ms){
  if(shared || workerFailed) return shared;
  try{
    if(typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) throw new Error("no worker");
    var url = URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
    shared = new Worker(url);
    shared.onmessage = function(){
      var list = subs.slice();
      for(var i = 0; i < list.length; i++){ try{ list[i](); }catch(e){ if(typeof console !== "undefined") console.warn(e); } }
    };
    shared.postMessage({ cmd: "start", ms: ms });
  }catch(e){ workerFailed = true; shared = null; }
  return shared;
}

function createTicker(ms, fn){
  ms = ms || 25;
  var running = false, fallbackId = null;
  function loop(){ if(!running) return; fn(); fallbackId = setTimeout(loop, ms); }
  return {
    start: function(){
      if(running) return; running = true;
      fn(); /* 시작 즉시 한 번 */
      if(ensureWorker(ms)){ subs.push(fn); }
      else { fallbackId = setTimeout(loop, ms); }
    },
    stop: function(){
      running = false;
      subs = subs.filter(function(f){ return f !== fn; });
      if(fallbackId){ clearTimeout(fallbackId); fallbackId = null; }
    },
    isRunning: function(){ return running; }
  };
}

export { createTicker };
