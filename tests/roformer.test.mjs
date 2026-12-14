/* 고음질 피아노 분리(BS-RoFormer): STFT가 torch.stft와 같은 정의인지, 되돌리기(iSTFT), 4초 조각 잇기, 피아노 파트 위치 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { stft, istftSlice, fftInPlace, N_FFT, HOP, F_BINS } from '../src/lib/piano/roformer/stft.js';
import { separateStemMono } from '../src/lib/piano/roformer/roformerCore.js';
import { ROFORMER_STEMS, CHUNK } from '../src/lib/piano/roformer/roformerModel.js';

function rng(seed){ let s = seed; return () => (s = (s*16807) % 2147483647) / 2147483647 - 0.5; }

test('FFT가 직접 계산한 DFT와 같다', () => {
  const n = 64, r = rng(3), buf = new Float32Array(2*n), x = [];
  for(let i=0;i<n;i++){ x.push([r(), r()]); buf[2*i] = x[i][0]; buf[2*i+1] = x[i][1]; }
  fftInPlace(buf, n);
  for(const k of [0, 1, 7, 31, 32, 63]){
    let re = 0, im = 0;
    for(let i=0;i<n;i++){ const a = -2*Math.PI*k*i/n; re += x[i][0]*Math.cos(a) - x[i][1]*Math.sin(a); im += x[i][0]*Math.sin(a) + x[i][1]*Math.cos(a); }
    assert.ok(Math.abs(buf[2*k]-re) < 1e-4 && Math.abs(buf[2*k+1]-im) < 1e-4, 'bin ' + k);
  }
});

test('STFT: 4초 조각은 모델 입력 모양 [2,1025,345], 가장자리는 반사 패딩·주기형 hann (torch.stft 정의)', () => {
  const r = rng(5), x = new Float32Array(CHUNK), y = new Float32Array(CHUNK);
  for(let i=0;i<CHUNK;i++){ x[i] = r(); y[i] = Math.sin(i*0.01); }
  const sp = stft([x, y]);
  assert.equal(sp.F, 1025); assert.equal(sp.T, 345);
  /* 첫 프레임(반사 패딩)과 중간 프레임을 직접 계산해 비교 */
  const refl = i => i < 0 ? -i : i >= CHUNK ? 2*(CHUNK-1) - i : i;
  for(const t of [0, 100]){
    for(const k of [0, 5, 512, 1024]){
      let re = 0, im = 0;
      for(let i=0;i<N_FFT;i++){
        const w = 0.5*(1 - Math.cos(2*Math.PI*i/N_FFT)), v = x[refl(t*HOP - N_FFT/2 + i)]*w, a = -2*Math.PI*k*i/N_FFT;
        re += v*Math.cos(a); im += v*Math.sin(a);
      }
      const idx = (0*F_BINS + k)*sp.T + t;
      assert.ok(Math.abs(sp.real[idx]-re) < 2e-3 && Math.abs(sp.imag[idx]-im) < 2e-3, `t${t} k${k}: ${sp.real[idx]} vs ${re}`);
    }
  }
});

test('iSTFT(STFT(x)) = x', () => {
  const r = rng(9), x = new Float32Array(CHUNK);
  for(let i=0;i<CHUNK;i++) x[i] = r();
  const sp = stft([x]);
  const y = istftSlice(sp.real, sp.imag, 0, sp.T, CHUNK);
  let err = 0; for(let i=0;i<CHUNK;i++) err = Math.max(err, Math.abs(x[i]-y[i]));
  assert.ok(err < 1e-4, 'max err ' + err);
});

/* 가짜 모델: 6개 파트 중 stemIdx 자리에만 입력 스펙트럼을 그대로(=마스크 1), 나머지는 0 */
function fakeModel(onlyIdx){
  return async (real, imag, F, T) => {
    const per = 2*F*T, re = new Float32Array(6*per), im = new Float32Array(6*per);
    re.set(real, onlyIdx*per); im.set(imag, onlyIdx*per);
    return { re, im };
  };
}

test('조각 잇기: 피아노 자리를 통과시키면 여러 조각(25% 겹침)을 이어도 원래 소리(L+R)/2가 그대로 나온다', async () => {
  const N = CHUNK*3 + 12345, r = rng(11), L = new Float32Array(N), R = new Float32Array(N);
  for(let i=0;i<N;i++){ L[i] = Math.sin(i*0.003) * 0.5 + r()*0.1; R[i] = r()*0.3; }
  const piano = ROFORMER_STEMS.indexOf('piano');
  assert.equal(piano, 5);
  let calls = 0;
  const out = await separateStemMono(L, R, piano, fakeModel(piano), (d, t) => { calls = t; });
  assert.equal(calls, Math.ceil((N - CHUNK/4)/(CHUNK*3/4)));
  let err = 0; for(let i=0;i<N;i++) err = Math.max(err, Math.abs(out[i] - 0.5*(L[i]+R[i])));
  assert.ok(err < 1e-4, 'max err ' + err);
});

test('조각 잇기: 다른 파트 자리에만 소리가 있으면 피아노 결과는 무음, 짧은 곡(4초 미만)도 처리', async () => {
  const N = 50000, L = new Float32Array(N).fill(0.2), R = new Float32Array(N).fill(-0.1);
  const out = await separateStemMono(L, R, 5, fakeModel(1), null);
  assert.equal(out.length, N);
  assert.ok(out.every(v => Math.abs(v) < 1e-6));
  const out2 = await separateStemMono(L, R, 5, fakeModel(5), null);
  assert.ok(Math.abs(out2[N>>1] - 0.05) < 1e-4);
});

test('취소하면 중간에 멈춘다', async () => {
  const N = CHUNK*3, L = new Float32Array(N), R = new Float32Array(N);
  let n = 0;
  const out = await separateStemMono(L, R, 5, fakeModel(5), () => { n++; }, () => n >= 1);
  assert.equal(out, null); assert.equal(n, 1);
});
