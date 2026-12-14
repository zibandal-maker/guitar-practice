/* 파트 분리 파이프라인 테스트.
   실제 htdemucs 모델(136~285MB)은 테스트 환경에서 받을 수 없어, 입출력 모양이 같은 가짜 ONNX 모델
   (스템 k = 입력 × 고정 이득)로 onnxruntime-web 실행·구간 분할·겹침 합산·다운샘플·믹스를 검증한다. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web';
import { separateCore } from '../src/lib/stems/separateCore.js';
import { STEM_NAMES, SEG, planChunks, halfband } from '../src/lib/stems/dsp.js';
import { mixStems, wavFromInt16, stemMono, PRESETS } from '../src/lib/stems/mixer.js';

const GAINS = [0.1, 0.2, 0.05, 0.3, 0.25, 0.1]; /* 가짜 모델의 스템별 이득 (drums..piano) */

test('구간 계획: 25% 겹침, 끝까지 덮음', () => {
  for(const total of [1000, SEG, SEG+1, 44100*95]){
    const p = planChunks(total);
    assert.equal(p[0].start, 0); assert.ok(p[0].first);
    const last = p[p.length-1]; assert.ok(last.last); assert.equal(last.start + last.len, total);
    for(let i=1;i<p.length;i++) assert.equal(p[i].start - p[i-1].start, SEG - (SEG>>2));
  }
});

test('ONNX 실행 + 겹침 합산 → 원 신호 × 이득 복원 (22.05kHz)', { timeout: 120000 }, async () => {
  ort.env.wasm.numThreads = 1;
  const sess = await ort.InferenceSession.create(readFileSync(new URL('./fixtures/fake-6stem.onnx', import.meta.url)));
  const sr = 44100, total = Math.round(sr*19.7);
  const L = new Float32Array(total), R = new Float32Array(total);
  for(let i=0;i<total;i++){ L[i] = 0.5*Math.sin(2*Math.PI*220*i/sr) + 0.1; R[i] = 0.3*Math.sin(2*Math.PI*1500*i/sr) - 0.05; }
  let prog = 0;
  const r = await separateCore(L, R, async (input) => {
    const res = await sess.run({ mix: new ort.Tensor('float32', input, [1, 2, SEG]) });
    return res.stems.data;
  }, (p) => { prog = p.done / p.total; });
  assert.equal(prog, 1);
  assert.equal(r.length, Math.ceil(total/2));
  assert.deepEqual(Object.keys(r.stems), STEM_NAMES);
  /* 정규화 왕복: out = g*(x-mean)/std*std + mean = g*x + (1-g)*mean  */
  let mean = 0; for(let i=0;i<total;i++) mean += (L[i]+R[i])/2; mean /= total;
  const eL = halfband(L), eR = halfband(R);
  let maxErr = 0;
  STEM_NAMES.forEach((name, k) => {
    const g = GAINS[k], [oL, oR] = r.stems[name];
    for(let i=30;i<r.length-30;i+=7){
      maxErr = Math.max(maxErr, Math.abs(oL[i]/32767 - (g*eL[i] + (1-g)*mean)), Math.abs(oR[i]/32767 - (g*eR[i] + (1-g)*mean)));
    }
  });
  assert.ok(maxErr < 2e-4, '복원 오차 ' + maxErr);
});

test('믹스: 기타만 / 기타 빼고 / WAV 헤더', () => {
  const n = 1000, mk = (v) => [new Int16Array(n).fill(v), new Int16Array(n).fill(-v)];
  const rec = { sr: 22050, length: n, names: STEM_NAMES.slice(), stems: {} };
  STEM_NAMES.forEach((s, k) => { rec.stems[s] = mk(100*(k+1)); });
  const g = mixStems(rec, PRESETS.guitarOnly.gains);
  assert.equal(g[0], 500); assert.equal(g[1], -500);
  const ng = mixStems(rec, PRESETS.noGuitar.gains);
  assert.equal(ng[0], 100+200+300+400+600);
  const wav = new DataView(wavFromInt16(g, 22050, 2));
  assert.equal(wav.getUint32(24, true), 22050); assert.equal(wav.getUint16(22, true), 2);
  assert.equal(wav.getUint32(40, true), n*2*2);
  const mono = stemMono(rec, 'guitar', 0, 0.01);
  assert.equal(mono.length, Math.ceil(0.01*22050));
  assert.ok(Math.abs(mono[0]) < 1e-9); /* L=+500, R=-500 → 0 */
});
