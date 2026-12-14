/* ========================================================================
   공용 오디오 엔진 — 앱 전체가 AudioContext 하나와 마스터 버스 하나를 같이 쓴다.
   - 예전엔 메트로놈·지판 소리·리듬·백킹이 각자 AudioContext를 만들었다.
     브라우저(특히 iOS Safari)는 동시에 만들 수 있는 개수가 적고, 컨텍스트마다
     출력 지연과 클럭이 달라 서로 박이 미세하게 어긋났다.
   - 마스터 버스: 게인 → 컴프레서(리미터처럼 세게) → 스피커.
     백킹+솔로+메트로놈이 겹쳐도 소리가 찌그러지지 않게 막는다.
   - smplr(샘플 악기)도 같은 컨텍스트를 쓰도록 window.__bkCtx에 연결해 둔다.
   ======================================================================== */

var ctx = null;
var master = null;
var unlocked = false;

function getCtx(){
  if(ctx) return ctx;
  if(typeof window === "undefined") return null;
  if(window.__bkCtx){ ctx = window.__bkCtx; return ctx; }
  var AC = window.AudioContext || window.webkitAudioContext;
  if(!AC) return null;
  try{ ctx = new AC({ latencyHint: "interactive" }); }
  catch(e){ try{ ctx = new AC(); }catch(e2){ ctx = null; } }
  if(ctx) window.__bkCtx = ctx;
  return ctx;
}

/* 마스터 입력 노드. 여기에 연결하면 리미터를 거친다. */
function getMaster(){
  var c = getCtx(); if(!c) return null;
  if(master && master.context === c) return master;
  var g = c.createGain(); g.gain.value = 0.9;
  var comp = c.createDynamicsCompressor();
  /* 평소엔 거의 안 건드리고, 여러 소리가 겹쳐 0dBFS에 가까워질 때만 누른다 */
  comp.threshold.value = -6; comp.knee.value = 4; comp.ratio.value = 12;
  comp.attack.value = 0.003; comp.release.value = 0.15;
  g.connect(comp); comp.connect(c.destination);
  master = g;
  return master;
}

/* 사용자 동작(클릭·터치) 안에서 불러야 소리가 난다. 재생 버튼마다 불러도 안전. */
function resumeAudio(){
  var c = getCtx(); if(!c) return Promise.resolve(null);
  var p = (c.state === "suspended" && c.resume) ? c.resume() : Promise.resolve();
  if(!unlocked){
    unlocked = true;
    /* iOS: 무음 버퍼를 한 번 재생해야 이후 예약한 소리가 난다 */
    try{
      var b = c.createBuffer(1, 1, c.sampleRate);
      var s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
    }catch(e){}
  }
  return Promise.resolve(p).then(function(){ return c; }, function(){ return c; });
}

/* 첫 터치/클릭에 자동으로 깨우기 (한 번만) */
function installAutoUnlock(){
  if(typeof window === "undefined" || window.__audioUnlockInstalled) return;
  window.__audioUnlockInstalled = true;
  function once(){
    resumeAudio();
    window.removeEventListener("pointerdown", once, true);
    window.removeEventListener("keydown", once, true);
  }
  window.addEventListener("pointerdown", once, true);
  window.addEventListener("keydown", once, true);
}

/* 시드 고정 난수 (mulberry32) — 생성기 결과를 다시 만들 수 있게 */
function seededRandom(seed){
  var a = (seed >>> 0) || 0x9e3779b9;
  return function(){
    a = (a + 0x6D2B79F5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* 노이즈 버퍼 캐시 (스네어·하이햇 합성음이 매번 버퍼를 새로 만들던 것 대체) */
var noiseCache = {};
function noiseBuffer(c, sec, shape){
  var key = c.sampleRate + ":" + sec + ":" + shape;
  if(noiseCache[key]) return noiseCache[key];
  var n = Math.max(1, Math.floor(c.sampleRate * sec));
  var buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
  var rnd = seededRandom(n * 31 + Math.round(shape * 100));
  for(var i = 0; i < n; i++) d[i] = (rnd()*2 - 1) * Math.pow(1 - i/n, shape);
  noiseCache[key] = buf;
  return buf;
}

export { getCtx, getMaster, resumeAudio, installAutoUnlock, seededRandom, noiseBuffer };
