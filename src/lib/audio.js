import { getCtx, getMaster, resumeAudio } from './audioEngine.js';
import { playPluck, stringFretFreq } from './pluck.js';

/* 지판 점을 눌렀을 때 소리: 예전 삼각파 대신 줄 합성(pluck.js), 공용 컨텍스트 사용.
   stringIdx: 0=6번줄(low E) ~ 5=1번줄 */
function playNote(stringIdx, fret){
  try{
    var ctx = getCtx(); if(!ctx) return;
    resumeAudio();
    playPluck(ctx, { freq: stringFretFreq(stringIdx, fret), t: ctx.currentTime + 0.005, dur: 1.2, gain: 0.55, dest: getMaster() });
  }catch(e){}
}

export { playNote };
