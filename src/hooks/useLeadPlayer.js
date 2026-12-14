import { useState, useRef, useEffect } from 'react';
import { getCtx, getMaster, resumeAudio } from '../lib/audioEngine.js';
import { createTicker } from '../lib/ticker.js';
import { playPluck, articulation, stringFretFreq } from '../lib/pluck.js';
import { soloSchedule } from '../lib/soloEngine.js';

/* ========================================================================
   솔로(리드) 재생기
   - 소리: 카플러스-스트롱 줄 합성(pluck.js). 벤딩·슬라이드·비브라토는 detune으로.
   - 박: 오디오 시각 look-ahead + 워커 타이머. 셔플·스윙 곡은 뒷박을 3연음 위치로.
   - 루프: 12마디가 빈틈없이 이어진다(예전엔 1박 쉬어 백킹과 어긋남).
   - BPM: 재생 중에 바꿔도 바로 반영(다음 음부터).
   - callResp: 3-4·7-8·11-12마디는 소리 없이 하이라이트만 → 내가 따라 치는 차례.
   start(config, startAt): startAt(오디오 시각)을 주면 백킹과 정확히 같이 시작.
   ======================================================================== */
function useLeadPlayer(){
  var pl = useState(false); var playing = pl[0]; var setPlaying = pl[1];
  var ix = useState(-1); var stepIdx = ix[0]; var setStepIdx = ix[1];
  var cfg = useRef({ bpm: 80, notes: [], loop: true, style: "straight", callResp: false });
  var st = useRef(null);       /* { loopStart, events, lengthBeats, k(다음 이벤트) } */
  var tickerRef = useRef(null);
  var uiTimers = useRef([]);
  var playingRef = useRef(false);

  function sec(){ return 60 / cfg.current.bpm; }
  function rebuild(){
    var c = cfg.current;
    var sc = soloSchedule(c.notes, { bpm: 60, style: c.style, callResp: c.callResp }); /* t = 박 단위 */
    return { events: sc.events, lengthBeats: sc.beats };
  }
  function scheduleEvent(ctx, ev, t){
    var c = cfg.current, n = c.notes[ev.i];
    if(n && !n.rest && !ev.muted){
      var dur = ev.dur * sec();
      var art = n.art || "";
      var a = articulation(art, t, dur);
      var muteNote = art === "x" || n.f < 0;
      var freq = stringFretFreq(n.s, Math.max(0, n.f));
      playPluck(ctx, { freq: freq, t: t, dur: dur * 0.95, gain: muteNote ? 0.25 : (a.soft ? 0.38 : 0.5),
        damp: muteNote || a.damp, detune: a.detune, vibrato: a.vibrato, dest: getMaster() });
    }
    var i = ev.i;
    var delay = Math.max(0, (t - ctx.currentTime) * 1000);
    var id = setTimeout(function(){ if(playingRef.current) setStepIdx(i); }, delay);
    uiTimers.current.push(id);
    if(uiTimers.current.length > 64) uiTimers.current.splice(0, 32);
  }
  function tick(){
    var ctx = getCtx(); var s = st.current; if(!ctx || !s) return;
    var horizon = ctx.currentTime + 0.12;
    var guard = 0;
    while(guard++ < 256){
      if(s.k >= s.events.length){
        if(!cfg.current.loop){ if(ctx.currentTime > s.loopStart + s.lengthBeats * sec()) stopInternal(); return; }
        s.loopStart += s.lengthBeats * sec(); s.k = 0;
        var nb = rebuild(); s.events = nb.events; s.lengthBeats = nb.lengthBeats;
        continue;
      }
      var ev = s.events[s.k];
      var t = s.loopStart + ev.t * sec();
      if(t >= horizon) break;
      if(t > ctx.currentTime - 0.05) scheduleEvent(ctx, ev, t);
      s.k++;
    }
  }
  function start(config, startAt){
    var ctx = getCtx(); if(!ctx) return;
    resumeAudio();
    stopInternal();
    cfg.current = Object.assign({}, cfg.current, config);
    var b = rebuild();
    st.current = { loopStart: startAt != null ? startAt : ctx.currentTime + 0.08, events: b.events, lengthBeats: b.lengthBeats, k: 0 };
    playingRef.current = true; setPlaying(true); setStepIdx(-1);
    if(!tickerRef.current) tickerRef.current = createTicker(25, tick);
    tickerRef.current.start();
  }
  function stopInternal(){
    playingRef.current = false;
    if(tickerRef.current) tickerRef.current.stop();
    uiTimers.current.forEach(clearTimeout); uiTimers.current = [];
    st.current = null;
    setPlaying(false); setStepIdx(-1);
  }
  /* 재생 중 설정 변경: BPM은 다음 음부터 이어지게 기준점을 옮긴다 */
  function update(patch){
    var s = st.current;
    if(s && patch.bpm && patch.bpm !== cfg.current.bpm){
      var ev = s.events[s.k];
      var nextBeat = ev ? ev.t : s.lengthBeats;
      var nextT = s.loopStart + nextBeat * sec();
      cfg.current.bpm = patch.bpm;
      s.loopStart = nextT - nextBeat * sec();
    }
    var needRebuild = patch.callResp != null && patch.callResp !== cfg.current.callResp;
    cfg.current = Object.assign({}, cfg.current, patch);
    if(s && needRebuild){ var nb = rebuild(); s.events = nb.events; }
  }
  useEffect(function(){ return function(){ playingRef.current = false; if(tickerRef.current) tickerRef.current.stop(); uiTimers.current.forEach(clearTimeout); }; }, []);
  return { playing: playing, stepIdx: stepIdx, start: start, stop: stopInternal, update: update,
    toggle: function(config){ if(playingRef.current) stopInternal(); else start(config); } };
}

export { useLeadPlayer };
