import { useState, useRef, useEffect } from 'react';
import { NOTE_VALS } from './theory.js';
import { getCtx, getMaster, resumeAudio } from './audioEngine.js';
import { createTicker } from './ticker.js';

/* ========================================================================
   메트로놈 엔진 v2
   - 오디오 시각 look-ahead 예약(박이 흔들리지 않음)은 그대로.
   - 바뀐 점:
     1) 깨우는 타이머를 워커로 → 탭을 뒤로 보내거나 화면이 무거울 때 클릭이 빠지던 문제 해결
     2) 앱 전체가 쓰는 AudioContext 하나 + 마스터 리미터 (백킹·솔로와 같은 시계)
     3) 클릭 소리: 단순 사인 "삑" → 미리 만든 우드블록풍 버퍼(강박·박·분할 3종)
     4) 박자표(2~7박), 음량, 탭 템포
   - onTick 리스너 계약 유지: (totalSub, isHead, beatIdx, beatsPerBar).
     리스너·화면 표시는 클릭 소리 시각에 맞춰 호출된다.
   ======================================================================== */

var clickCache = {};
/* 우드블록풍 클릭: 두 개의 감쇠 사인 + 아주 짧은 잡음 어택 */
function renderClick(sr, type){
  var f = type === 2 ? 1750 : (type === 1 ? 1250 : 900);
  var amp = type === 2 ? 1 : (type === 1 ? 0.75 : 0.42);
  var n = Math.floor(sr * 0.07), out = new Float32Array(n);
  var seed = 12345 + type;
  for(var i = 0; i < n; i++){
    var t = i / sr;
    seed = (seed * 16807) % 2147483647;
    var noise = (seed / 2147483647 * 2 - 1) * Math.exp(-t / 0.0015) * 0.35;
    var body = Math.sin(2*Math.PI*f*t) * Math.exp(-t / 0.018) + 0.45 * Math.sin(2*Math.PI*f*2.71*t) * Math.exp(-t / 0.008);
    out[i] = amp * 0.6 * (body + noise) * Math.min(1, i / 8);
  }
  return out;
}
function clickBuffer(ctx, type){
  var key = ctx.sampleRate + ":" + type;
  if(clickCache[key]) return clickCache[key];
  var d = renderClick(ctx.sampleRate, type);
  var b = ctx.createBuffer(1, d.length, ctx.sampleRate);
  b.getChannelData(0).set(d);
  clickCache[key] = b;
  return b;
}

function useMetronome(){
  var st = useState(80); var bpm = st[0]; var setBpmS = st[1];
  var pl = useState(false); var playing = pl[0]; var setPlaying = pl[1];
  var bt = useState(0); var beat = bt[0]; var setBeat = bt[1];
  var nv = useState("q"); var noteVal = nv[0]; var setNoteVal = nv[1];
  var mt = useState(4); var meter = mt[0]; var setMeterS = mt[1];
  var vl = useState(0.8); var vol = vl[0]; var setVol = vl[1];

  var tickerRef = useRef(null);
  var beatRef = useRef(0);           /* 시작부터의 분할(subdivision) 인덱스 */
  var nextTime = useRef(0);          /* 다음 클릭 예약 오디오 시각 */
  var playingRef = useRef(false);
  var uiTimers = useRef([]);
  var outRef = useRef(null);         /* 메트로놈 전용 음량 노드 */
  var taps = useRef([]);

  var bpmRef = useRef(80); bpmRef.current = bpm;
  var noteValRef = useRef("q"); noteValRef.current = noteVal;
  var meterRef = useRef(4); meterRef.current = meter;
  var listenersRef = useRef([]);

  function out(ctx){
    if(!outRef.current || outRef.current.context !== ctx){
      var g = ctx.createGain(); g.connect(getMaster()); outRef.current = g;
    }
    return outRef.current;
  }
  useEffect(function(){ if(outRef.current) outRef.current.gain.value = vol; }, [vol]);

  function curSub(){
    var v = NOTE_VALS.filter(function(n){ return n.id === noteValRef.current; })[0] || NOTE_VALS[0];
    return v.sub;
  }
  function click(ctx, type, t){
    var s = ctx.createBufferSource(); s.buffer = clickBuffer(ctx, type);
    var o = out(ctx); o.gain.value = vol;
    s.connect(o); s.start(t);
  }
  function scheduleTick(ctx, totalSub, t){
    var sub = curSub(), m = meterRef.current;
    var posInBeat = totalSub % sub;
    var beatIdx = Math.floor(totalSub / sub);
    var beatNum = beatIdx % m;
    var type = (posInBeat !== 0) ? 0 : (beatNum === 0 ? 2 : 1);
    click(ctx, type, t);
    var isHead = (posInBeat === 0);
    var delay = Math.max(0, (t - ctx.currentTime) * 1000);
    var id = setTimeout(function(){
      if(!playingRef.current) return;
      if(isHead) setBeat(beatNum);
      var ls = listenersRef.current;
      for(var i = 0; i < ls.length; i++){ try{ ls[i](totalSub, isHead, beatIdx, m); }catch(e){} }
    }, delay);
    uiTimers.current.push(id);
    if(uiTimers.current.length > 64) uiTimers.current.splice(0, 32);
  }
  function scheduler(){
    var ctx = getCtx(); if(!ctx || !playingRef.current) return;
    var guard = 0;
    while(nextTime.current < ctx.currentTime + 0.1 && guard++ < 64){ /* 100ms look-ahead */
      /* 아주 오래 멈췄다 깨어난 경우 지난 클릭은 몰아서 내지 않고 건너뛴다 */
      if(nextTime.current > ctx.currentTime - 0.05) scheduleTick(ctx, beatRef.current, nextTime.current);
      nextTime.current += (60 / bpmRef.current) / curSub();
      beatRef.current++;
    }
  }

  function start(){
    var ctx = getCtx(); if(!ctx) return;
    resumeAudio();
    playingRef.current = true; setPlaying(true);
    beatRef.current = 0;
    nextTime.current = ctx.currentTime + 0.06;
    if(!tickerRef.current) tickerRef.current = createTicker(25, scheduler);
    tickerRef.current.start();
  }
  function stop(){
    playingRef.current = false; setPlaying(false);
    if(tickerRef.current) tickerRef.current.stop();
    uiTimers.current.forEach(clearTimeout); uiTimers.current = [];
    setBeat(0); beatRef.current = 0;
  }
  function toggle(){ if(playingRef.current) stop(); else start(); }
  function setBpm(v){ setBpmS(Math.max(30, Math.min(260, Math.round(v)))); }

  /* 음표(분할 수) 변경 시, 재생 중이면 다음 박 머리에 맞춰 카운터 정렬 */
  function changeNoteVal(id){
    if(playingRef.current){
      var sub = curSub();
      var curBeat = Math.floor(beatRef.current / sub);
      var v = NOTE_VALS.filter(function(n){ return n.id === id; })[0] || NOTE_VALS[0];
      /* 다음 박 머리 시각도 같이 맞춘다 (예전엔 카운터만 바꿔 한 박이 짧아졌다) */
      var remainSubs = sub - (beatRef.current % sub);
      if(remainSubs === sub) remainSubs = 0;
      nextTime.current += remainSubs * (60 / bpmRef.current) / sub;
      beatRef.current = (curBeat + (remainSubs ? 1 : 0)) * v.sub;
      noteValRef.current = id;
    }
    setNoteVal(id);
  }
  /* 박자표 변경: 재생 중이면 다음 박부터 새 마디로 */
  function setMeter(m){ meterRef.current = m; setMeterS(m); }

  /* 탭 템포: 최근 4번 두드린 간격의 중앙값 */
  function tap(){
    var now = (typeof performance !== "undefined" ? performance.now() : Date.now());
    var arr = taps.current.filter(function(x){ return now - x < 2500; });
    arr.push(now); taps.current = arr.slice(-5);
    if(taps.current.length >= 2){
      var iv = [];
      for(var i = 1; i < taps.current.length; i++) iv.push(taps.current[i] - taps.current[i-1]);
      iv.sort(function(a, b){ return a - b; });
      var med = iv[Math.floor(iv.length / 2)];
      if(med > 0) setBpm(60000 / med);
    }
  }

  useEffect(function(){ return function(){ playingRef.current = false; if(tickerRef.current) tickerRef.current.stop(); uiTimers.current.forEach(clearTimeout); }; }, []);

  return {
    bpm: bpm, setBpm: setBpm, playing: playing, beat: beat,
    noteVal: noteVal, setNoteVal: changeNoteVal,
    meter: meter, setMeter: setMeter, vol: vol, setVol: setVol, tap: tap,
    toggle: toggle, stop: stop,
    onTick: function(fn){
      listenersRef.current.push(fn);
      return function(){ listenersRef.current = listenersRef.current.filter(function(x){ return x !== fn; }); };
    }
  };
}

export { useMetronome, renderClick, clickBuffer };
