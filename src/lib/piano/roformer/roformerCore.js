/* 고음질 분리의 조각 처리(순수 함수, Node 테스트 대상).
   4초 조각을 25% 겹쳐 STFT → 모델 → 한 파트만 iSTFT → 직선 교차 페이드로 이어 모노로 돌려준다.
   조각 나누기·교차 페이드 방식은 elicwhite/bs-roformer-web (MIT)과 같게 맞춤. */
import { stft, istftSlice } from './stft.js';
import { CHUNK } from './roformerModel.js';

/* runModel(real, imag, F, T) → Promise<{ re, im }> ([S,2,F,T] 평탄 배열)
   onChunk(done, total), isCancelled() → true면 중단(null 반환) */
async function separateStemMono(L, R, stemIdx, runModel, onChunk, isCancelled, chunk){
  chunk = chunk || CHUNK;
  var N = L.length, OV = Math.floor(chunk*0.25), STEP = chunk - OV, nSeg = Math.max(1, Math.ceil((N - OV)/STEP));
  var out = new Float32Array(N);
  for(var s = 0; s < nSeg; s++){
    if(isCancelled && isCancelled()) return null;
    var start = s*STEP, len = Math.min(chunk, N - start);
    if(len <= 0) break;
    var cl = new Float32Array(chunk), cr = new Float32Array(chunk);
    cl.set(L.subarray(start, start + len)); cr.set(R.subarray(start, start + len));
    var sp = stft([cl, cr]);
    var res = await runModel(sp.real, sp.imag, sp.F, sp.T);
    var re = res.re, im = res.im, per = sp.F*sp.T, base = stemIdx*2*per;
    if(re.length < (stemIdx + 1)*2*per) throw new Error('분리 모델 출력 길이가 예상과 달라요 (' + re.length + ')');
    var yl = istftSlice(re, im, base, sp.T, chunk), yr = istftSlice(re, im, base + per, sp.T, chunk);
    for(var i = 0; i < len; i++){
      var w = 1;
      if(s > 0 && i < OV) w = i/OV;
      if(s < nSeg - 1 && i >= chunk - OV) w = 1 - (i - (chunk - OV))/OV;
      out[start + i] += 0.5*(yl[i] + yr[i])*w;
    }
    onChunk && onChunk(s + 1, nSeg);
  }
  return out;
}

export { separateStemMono };
