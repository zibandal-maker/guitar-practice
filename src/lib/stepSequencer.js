import { getCtx, getMaster, resumeAudio } from './audioEngine.js';
import { createTicker } from './ticker.js';
import { playPluck, stringFretFreq } from './pluck.js';

/* ========================================================================
   간단 스텝 시퀀서 — 리듬 탭의 세 엔진(리듬 패턴·스트럼·챌린지)이 같이 쓴다.
   예전엔 setTimeout 체인에서 "지금 당장" 소리를 냈다. 타이머가 몇 ms만 늦어도
   그대로 박이 흔들렸고(특히 16분), 화면이 바쁘면 더 심했다.
   이제는 오디오 시각에 미리 예약(look-ahead 100ms)하고, 화면 표시만 소리 시각에 맞춰 늦게 부른다.
   opts: stepsPerBeat, getBpm(), onStep(stepIdx, t, ctx), onUi(stepIdx)
   ======================================================================== */
function createStepSequencer(opts){
  var ticker = null, next = 0, step = 0, running = false, uiTimers = [];
  function tick(){
    var ctx = getCtx(); if(!ctx || !running) return;
    var guard = 0;
    while(next < ctx.currentTime + 0.1 && guard++ < 64){
      var s = step, t = next;
      if(t > ctx.currentTime - 0.05){
        try{ opts.onStep(s, t, ctx); }catch(e){}
        if(opts.onUi){
          var id = setTimeout(function(){ if(running) opts.onUi(s); }, Math.max(0, (t - ctx.currentTime) * 1000));
          uiTimers.push(id); if(uiTimers.length > 64) uiTimers.splice(0, 32);
        }
      }
      next += 60 / opts.getBpm() / opts.stepsPerBeat;
      step++;
    }
  }
  return {
    start: function(){
      var ctx = getCtx(); if(!ctx) return;
      resumeAudio();
      running = true; step = 0; next = ctx.currentTime + 0.06;
      if(!ticker) ticker = createTicker(25, tick);
      ticker.start();
    },
    stop: function(){
      running = false;
      if(ticker) ticker.stop();
      uiTimers.forEach(clearTimeout); uiTimers = [];
    }
  };
}

/* 스트럼 소리: 열린 G 코드를 줄 합성으로 실제로 긁는다.
   type 1 = 다운(6→1번줄, 세게), 2 = 업(1→3번줄 위주, 약하게), 3 = 뮤트 커팅(줄을 눌러 짧게 '칙') */
var G_OPEN = [3, 2, 0, 0, 0, 3];
function strum(ctx, type, t, dest){
  dest = dest || getMaster();
  var order = type === 2 ? [5, 4, 3, 2] : [0, 1, 2, 3, 4, 5];
  var gap = type === 2 ? 0.007 : 0.009;
  order.forEach(function(s, k){
    playPluck(ctx, { freq: stringFretFreq(s, G_OPEN[s]), t: t + k * gap, dur: type === 3 ? 0.05 : (type === 1 ? 0.5 : 0.3),
      gain: type === 3 ? 0.22 : (type === 1 ? 0.24 : 0.16), damp: type === 3, dest: dest });
  });
}

export { createStepSequencer, strum };
