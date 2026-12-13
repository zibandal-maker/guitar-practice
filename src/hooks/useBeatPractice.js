import { useState, useRef, useEffect } from 'react';
import { beatPosAt, timeAtBeatPos, nearestGrid, barBeatOf, median } from '../lib/beatAnalysis.js';
import { createOnsetDetector, sensitivityToThreshold, onsetWorkletURL } from '../lib/onsetDetector.js';
import { loadBeatSettings, saveBeatSettings } from '../lib/storage.js';

/* ========================================================================
   곡 박자 연습 엔진
   - 곡 시각(audio.currentTime) ↔ 오디오 클럭(ctx.currentTime) 대응을 매 25ms 갱신
   - 분석된 비트 격자에 맞춰 클릭을 오디오 클럭으로 미리 예약 → 배속을 바꿔도 곡과 함께 감
   - 마이크 타격 시각(워클릿, 샘플 단위) → 지연 보정 → 곡 시각 → 가장 가까운 격자와의 차이(ms)
   ======================================================================== */

var LOOKAHEAD = 0.15;   /* 클릭 예약 범위(초) */
var TICK_MS = 25;

function useBeatPractice(audioRef, analysis){
  var saved = loadBeatSettings();
  var co = useState(false); var clickOn = co[0]; var setClickOn = co[1];
  var cs = useState(saved.clickSub || 1); var clickSub = cs[0]; var setClickSub = cs[1];
  var cv = useState(saved.clickVol == null ? 0.7 : saved.clickVol); var clickVol = cv[0]; var setClickVol = cv[1];
  var sy = useState(saved.syncMs || 0); var syncMs = sy[0]; var setSyncMs = sy[1];
  var lt = useState(saved.latencyMs == null ? null : saved.latencyMs); var latencyMs = lt[0]; var setLatencyMs = lt[1];
  var bl = useState(!!saved.bleed); var bleed = bl[0]; var setBleed = bl[1];
  var se = useState(saved.sensitivity || 5); var sensitivity = se[0]; var setSensitivity = se[1];
  var gs = useState(saved.gradeSub || 0); var gradeSub = gs[0]; var setGradeSub = gs[1]; /* 0=곡 분석값 따름 */
  var mo = useState(false); var micOn = mo[0]; var setMicOn = mo[1];
  var me = useState(null); var micError = me[0]; var setMicError = me[1];
  var ml = useState(0); var micLevel = ml[0]; var setMicLevel = ml[1];
  var ht = useState([]); var hits = ht[0]; var setHits = ht[1];
  var cl = useState({ running: false, msg: null }); var calib = cl[0]; var setCalib = cl[1];
  var ka = useState(false); var keepAlive = ka[0]; var setKeepAlive = ka[1]; /* 속도 트레이너(마디 세기)용 */

  var ctxRef = useRef(null);
  var anchorRef = useRef({ valid: false, s0: 0, c0: 0, rate: 1, resetAt: 0 });
  var lastPosRef = useRef(-1);                 /* 마지막으로 예약한 격자 위치(박 단위) */
  var nodesRef = useRef([]);                   /* 예약된 클릭 {g, t} */
  var clickTimesRef = useRef([]);              /* 최근 클릭 오디오 시각(스피커 유입 제거용) */
  var micRef = useRef(null);                   /* {stream, src, node} */
  var calibRef = useRef(null);                 /* 보정 중 수집 버퍼 */
  var barListeners = useRef([]);
  var lastBarRef = useRef(null);

  /* 타이머/콜백에서 최신 값을 읽기 위한 ref */
  var live = useRef({});
  live.current = { analysis: analysis, clickOn: clickOn, clickSub: clickSub, clickVol: clickVol, syncMs: syncMs,
    latencyMs: latencyMs || 0, bleed: bleed, gradeSub: gradeSub, micOn: micOn };

  useEffect(function(){
    saveBeatSettings({ clickSub: clickSub, clickVol: clickVol, syncMs: syncMs, latencyMs: latencyMs,
      bleed: bleed, sensitivity: sensitivity, gradeSub: gradeSub });
  }, [clickSub, clickVol, syncMs, latencyMs, bleed, sensitivity, gradeSub]);

  function ensureCtx(){
    if(!ctxRef.current){
      try{ ctxRef.current = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" }); }
      catch(e){ ctxRef.current = null; }
    }
    var ctx = ctxRef.current;
    if(ctx && ctx.state === "suspended"){ try{ ctx.resume(); }catch(e){} }
    return ctx;
  }

  function scheduleClick(type, t, vol, standalone){
    var ctx = ctxRef.current; if(!ctx) return;
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.frequency.value = type === 2 ? 1500 : (type === 1 ? 1000 : 700);
    var peak = (type === 2 ? 0.9 : (type === 1 ? 0.65 : 0.3)) * vol;
    if(peak <= 0.0002) return;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.05);
    if(!standalone) nodesRef.current.push({ g: g, t: t });
    clickTimesRef.current.push(t);
    if(clickTimesRef.current.length > 64) clickTimesRef.current.shift();
  }
  /* 아직 울리지 않은 클릭 취소 (정지·탐색·구간 점프·배속 변경 시) */
  function cancelFuture(){
    var ctx = ctxRef.current; var now = ctx ? ctx.currentTime : 0;
    nodesRef.current.forEach(function(n){ if(n.t > now){ try{ n.g.disconnect(); }catch(e){} } });
    nodesRef.current = [];
    clickTimesRef.current = clickTimesRef.current.filter(function(t){ return t <= now; });
  }

  /* 곡 시각 → 오디오 클럭 시각 (싱크 보정 포함) */
  function ctxOfSong(sp){
    var a = anchorRef.current;
    return a.c0 + (sp - a.s0) / a.rate + live.current.syncMs / 1000;
  }
  /* 오디오 클럭 시각(싱크 제외) → 곡 시각 */
  function songOfCtx(c){
    var a = anchorRef.current;
    return a.s0 + (c - a.c0) * a.rate;
  }

  function tick(){
    var ctx = ctxRef.current, el = audioRef.current, L = live.current;
    var an = L.analysis;
    if(!el || !an || !an.beats || an.beats.length < 2) return;
    var A = anchorRef.current;
    if(el.paused || el.ended || el.readyState < 2){
      if(A.valid){ A.valid = false; cancelFuture(); }
      return;
    }
    /* 마디 경계 알림(속도 트레이너용) — 곡 시각만 있으면 됨 */
    var curPos = beatPosAt(an.beats, el.currentTime);
    if(curPos >= 0){
      var bb = barBeatOf(Math.floor(curPos), an.downbeat || 0, an.meter || 4);
      if(lastBarRef.current !== null && bb.bar === lastBarRef.current + 1 && bb.bar > 0){
        barListeners.current.forEach(function(fn){ try{ fn(bb.bar); }catch(e){} });
      }
      lastBarRef.current = bb.bar;
    }
    if(!ctx || ctx.state !== "running") return;
    var c = ctx.currentTime, s = el.currentTime, rate = el.playbackRate || 1;
    var needReset = !A.valid || Math.abs(rate - A.rate) > 1e-6;
    if(!needReset){
      var diff = s - (A.s0 + (c - A.c0) * A.rate);
      if(Math.abs(diff) > 0.25) needReset = true;        /* 탐색/구간 점프 */
      else A.s0 += 0.05 * diff;                           /* 미세 흔들림 평활 */
    }
    if(needReset){
      anchorRef.current = A = { valid: true, s0: s, c0: c, rate: rate, resetAt: c };
      cancelFuture();
      var p0 = beatPosAt(an.beats, s);
      lastPosRef.current = Math.floor(p0 * L.clickSub - 1e-6) / L.clickSub;
    }
    if(!L.clickOn){ lastPosRef.current = Math.floor(beatPosAt(an.beats, songOfCtx(c)) * L.clickSub) / L.clickSub; return; }
    var sub = L.clickSub, maxPos = an.beats.length - 1;
    var pos = lastPosRef.current;
    for(var guard = 0; guard < 64; guard++){
      var np = Math.round((pos + 1/sub) * sub) / sub;
      if(np > maxPos) break;
      var tc = ctxOfSong(timeAtBeatPos(an.beats, np));
      if(tc > c + LOOKAHEAD) break;
      pos = np;
      if(tc < c - 0.005 || np < 0) continue;
      var bi = Math.floor(np + 1e-9), si = Math.round((np - bi) * sub);
      var type = si !== 0 ? 0 : (barBeatOf(bi, an.downbeat || 0, an.meter || 4).beat === 1 ? 2 : 1);
      scheduleClick(type, Math.max(tc, c), L.clickVol);
    }
    lastPosRef.current = pos;
  }

  /* 연습 엔진은 곡 분석이 있고 (클릭·마이크·트레이너 중 하나)가 켜졌을 때만 돈다 */
  useEffect(function(){
    if(!(clickOn || micOn || keepAlive)) { cancelFuture(); anchorRef.current.valid = false; return; }
    if(clickOn || micOn) ensureCtx();
    var id = setInterval(tick, TICK_MS);
    return function(){ clearInterval(id); };
  }, [clickOn, micOn, keepAlive, analysis]);
  /* 클릭을 끄면 예약된 것도 취소 */
  useEffect(function(){ if(!clickOn) cancelFuture(); else anchorRef.current.valid = false; }, [clickOn, clickSub, syncMs]);

  /* ---------------- 마이크 ---------------- */
  function onOnset(frame){
    var ctx = ctxRef.current; if(!ctx) return;
    var tc = frame / ctx.sampleRate;
    if(calibRef.current){ calibRef.current.onsets.push(tc); return; }
    var L = live.current, an = L.analysis, A = anchorRef.current, el = audioRef.current;
    if(!an || !an.beats || !A.valid || !el || el.paused) return;
    var heard = tc - L.latencyMs / 1000;                   /* 연주자가 친 순간(들은 시각 기준) */
    /* 스피커 클릭이 마이크로 다시 들어온 소리 제거 */
    if(L.clickOn && L.bleed){
      var ct = clickTimesRef.current;
      for(var i = ct.length - 1; i >= 0; i--){ if(Math.abs(heard - ct[i]) < 0.012) return; }
    }
    var cSong = heard - L.syncMs / 1000;
    if(cSong < A.resetAt + 0.05) return;                    /* 점프 직후는 대응 불확실 */
    var sp = songOfCtx(cSong);
    var sub = L.gradeSub || an.sub || 2;
    if(sub === 3 && !an.swing && L.gradeSub !== 3) sub = 2;
    var g = nearestGrid(an.beats, sp, sub);
    if(g.beatIdx < 0 || g.beatIdx > an.beats.length) return;
    var errMs = g.errSec / A.rate * 1000;
    var bb = barBeatOf(g.beatIdx, an.downbeat || 0, an.meter || 4);
    var hit = { errMs: Math.round(errMs), bar: bb.bar, beatInBar: bb.beat, subIdx: g.subIdx, sub: sub,
      rate: A.rate, at: Date.now() };
    setHits(function(prev){ var n = prev.concat([hit]); return n.length > 400 ? n.slice(-400) : n; });
  }

  function startMic(){
    var ctx = ensureCtx();
    setMicError(null);
    if(!ctx){ setMicError("이 브라우저는 Web Audio를 지원하지 않습니다."); return Promise.resolve(false); }
    if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
      setMicError("마이크를 쓸 수 없습니다 (HTTPS 주소에서 열어 주세요)."); return Promise.resolve(false);
    }
    return navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    .then(function(stream){
      var src = ctx.createMediaStreamSource(stream);
      var thr = sensitivityToThreshold(sensitivity);
      function handle(d){
        if(d.meter != null) setMicLevel(d.meter);
        else if(d.frame != null) onOnset(d.frame);
      }
      if(ctx.audioWorklet && window.AudioWorkletNode){
        return ctx.audioWorklet.addModule(onsetWorkletURL()).then(function(){
          var node = new AudioWorkletNode(ctx, "gp-onset", { numberOfInputs: 1, numberOfOutputs: 1,
            outputChannelCount: [1], processorOptions: { threshold: thr } });
          node.port.onmessage = function(ev){ handle(ev.data); };
          /* 출력은 무음 게인으로 연결 → 그래프가 계속 돌게 함 (스피커로는 안 나감) */
          var mute = ctx.createGain(); mute.gain.value = 0;
          src.connect(node); node.connect(mute); mute.connect(ctx.destination);
          micRef.current = { stream: stream, src: src, node: node, mute: mute, worklet: true };
          setMicOn(true); return true;
        });
      }
      /* 구형 브라우저: ScriptProcessor 대체 경로 */
      var bufSize = 512;
      var sp = ctx.createScriptProcessor(bufSize, 1, 1);
      var det = createOnsetDetector(ctx.sampleRate, { threshold: thr });
      sp.onaudioprocess = function(ev){
        var start = Math.round(ev.playbackTime * ctx.sampleRate) - bufSize;
        var out = det.process(ev.inputBuffer.getChannelData(0), start);
        if(out) out.forEach(handle);
      };
      var mute2 = ctx.createGain(); mute2.gain.value = 0;
      src.connect(sp); sp.connect(mute2); mute2.connect(ctx.destination);
      micRef.current = { stream: stream, src: src, node: sp, mute: mute2, det: det, worklet: false };
      setMicOn(true); return true;
    })
    .catch(function(err){
      setMicError(err && err.name === "NotAllowedError" ? "마이크 권한이 거부되었습니다. 브라우저 주소창의 권한 설정에서 허용해 주세요."
        : "마이크를 켤 수 없습니다: " + ((err && err.message) || err));
      return false;
    });
  }
  function stopMic(){
    var m = micRef.current; micRef.current = null;
    if(m){
      try{ m.src.disconnect(); m.node.disconnect(); m.mute.disconnect(); }catch(e){}
      m.stream.getTracks().forEach(function(t){ t.stop(); });
    }
    setMicOn(false); setMicLevel(0);
  }
  useEffect(function(){
    var m = micRef.current; if(!m) return;
    var thr = sensitivityToThreshold(sensitivity);
    if(m.worklet) m.node.port.postMessage({ threshold: thr });
    else if(m.det) m.det.setThreshold(thr);
  }, [sensitivity]);
  useEffect(function(){ return function(){ stopMic(); cancelFuture(); }; }, []);

  /* ---------------- 지연 보정 ----------------
     클릭 8번을 내고 마이크에 잡힌 시각과 비교한다.
     스피커: 클릭 소리가 그대로 마이크로 들어와 자동 측정 (= 스피커 유입 있음).
     이어폰: 클릭에 맞춰 줄을 치면 그 차이를 측정. */
  function calibrate(){
    var ctx = ensureCtx();
    if(!ctx || !micRef.current){ setCalib({ running: false, msg: "먼저 마이크를 켜 주세요." }); return; }
    var start = ctx.currentTime + 0.6, gap = 0.6, n = 8, clicks = [];
    for(var i = 0; i < n; i++){ clicks.push(start + i * gap); scheduleClick(i === 0 ? 2 : 1, start + i * gap, 1, true); }
    calibRef.current = { onsets: [] };
    setCalib({ running: true, msg: "클릭 8번이 울립니다. 이어폰이면 클릭에 맞춰 줄을 치세요." });
    setTimeout(function(){
      var on = calibRef.current ? calibRef.current.onsets : []; calibRef.current = null;
      var deltas = [];
      clicks.forEach(function(ct){
        for(var k = 0; k < on.length; k++){ var d = on[k] - ct; if(d >= -0.08 && d <= 0.4){ deltas.push(d); break; } }
      });
      if(deltas.length < 5){
        setCalib({ running: false, msg: "소리가 " + deltas.length + "번만 잡혔습니다. 마이크 민감도를 올리거나, 클릭에 맞춰 줄을 쳐서 다시 해 보세요." });
        return;
      }
      var med = median(deltas);
      var mad = median(deltas.map(function(d){ return Math.abs(d - med); }));
      var isBleed = mad < 0.004 && med > 0.005;   /* 기계처럼 일정 → 스피커 클릭이 그대로 들어온 것 */
      setLatencyMs(Math.round(med * 1000));
      setBleed(isBleed);
      setCalib({ running: false, msg: "지연 " + Math.round(med * 1000) + "ms로 맞췄습니다" +
        (isBleed ? " (스피커 소리가 마이크로 들어옵니다. 이어폰을 쓰면 채점이 정확해집니다)" : " (편차 ±" + Math.round(mad * 1000) + "ms)") + "." });
    }, (0.6 + n * gap + 0.6) * 1000);
  }

  return {
    ensureCtx: ensureCtx,
    clickOn: clickOn, setClickOn: setClickOn, clickSub: clickSub, setClickSub: setClickSub,
    clickVol: clickVol, setClickVol: setClickVol, syncMs: syncMs, setSyncMs: setSyncMs,
    latencyMs: latencyMs, setLatencyMs: setLatencyMs, bleed: bleed, setBleed: setBleed,
    sensitivity: sensitivity, setSensitivity: setSensitivity, gradeSub: gradeSub, setGradeSub: setGradeSub,
    micOn: micOn, micError: micError, micLevel: micLevel, startMic: startMic, stopMic: stopMic,
    hits: hits, clearHits: function(){ setHits([]); },
    calib: calib, calibrate: calibrate, setKeepAlive: setKeepAlive,
    onBar: function(fn){
      barListeners.current.push(fn);
      return function(){ barListeners.current = barListeners.current.filter(function(x){ return x !== fn; }); };
    }
  };
}

export { useBeatPractice };
