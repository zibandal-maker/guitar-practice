/* 분리 본체: 정규화 → 7.8초 구간별 모델 실행 → 겹침 합산 → 22.05kHz Int16 파트.
   runChunk(input Float32Array[2*SEG]) → Promise<Float32Array[6*2*SEG]> 만 바꿔 끼우면 되도록 분리 (테스트용) */
import { STEM_NAMES, SEG, OVERLAP, planChunks, OverlapAdder } from './dsp.js';

async function separateCore(L, R, runChunk, onProgress, isCancelled){
  var total = L.length, i;
  /* demucs와 같은 곡 전체 정규화 (모노 기준 평균/표준편차) */
  var mean = 0;
  for(i=0; i<total; i++) mean += (L[i]+R[i])*0.5;
  mean /= total || 1;
  var v = 0;
  for(i=0; i<total; i++){ var m = (L[i]+R[i])*0.5 - mean; v += m*m; }
  var std = Math.sqrt(v/(total||1)) || 1;
  if(std < 1e-5) std = 1; /* 무음 */

  var plan = planChunks(total, SEG, OVERLAP);
  var adder = new OverlapAdder(total, STEM_NAMES.length, 2, OVERLAP);
  var input = new Float32Array(2*SEG);
  var t0 = Date.now();
  for(var c=0; c<plan.length; c++){
    if(isCancelled && isCancelled()) throw new Error('cancelled');
    var ch = plan[c];
    input.fill(0);
    for(i=0; i<ch.len; i++){
      input[i] = (L[ch.start+i]-mean)/std;
      input[SEG+i] = (R[ch.start+i]-mean)/std;
    }
    var o = await runChunk(input);
    adder.add(ch, function(st, cc, j){ return o[(st*2+cc)*SEG + j]*std + mean; });
    var el = (Date.now()-t0)/1000;
    if(onProgress) onProgress({ done: c+1, total: plan.length, etaSec: Math.round(el/(c+1)*(plan.length-c-1)) });
  }
  var stems = {};
  STEM_NAMES.forEach(function(name, k){ stems[name] = adder.out[k]; });
  return { sr: 22050, length: adder.outLen, stems: stems, seconds: Math.round((Date.now()-t0)/1000) };
}

export { separateCore };
