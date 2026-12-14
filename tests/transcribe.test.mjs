/* 악보 추출 테스트: 합성 기타 음(Karplus-Strong) → Basic Pitch(실제 모델, CPU) → 음표 → 박 격자 → 타브 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as tf from '@tensorflow/tfjs';
import { BasicPitch } from '@spotify/basic-pitch/esm/inference.js';
import { extractNotes } from '../src/lib/transcribe/notes.js';
import { buildScore } from '../src/lib/transcribe/score.js';
import { assignTab, asciiTab } from '../src/lib/transcribe/guitarTab.js';

const SR = 22050;
const modelDir = fileURLToPath(new URL('../public/models/basic-pitch/', import.meta.url));

function loadModel(){
  const json = JSON.parse(readFileSync(modelDir + 'model.json', 'utf8'));
  const bin = readFileSync(modelDir + json.weightsManifest[0].paths[0]);
  const handler = tf.io.fromMemory({
    modelTopology: json.modelTopology, format: json.format, generatedBy: json.generatedBy,
    convertedBy: json.convertedBy, weightSpecs: json.weightsManifest[0].weights,
    weightData: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
    userDefinedMetadata: json.userDefinedMetadata, signature: json.signature
  });
  return tf.loadGraphModel(handler);
}

/* 뜯는 현 소리 (Karplus-Strong) */
function pluck(out, t0, midi, dur, amp){
  const f = 440*Math.pow(2, (midi-69)/12), N = Math.round(SR/f);
  let seed = midi*7919 + Math.round(t0*1000);
  const rnd = () => ((seed = (seed*1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)*2-1;
  const buf = new Float32Array(N); for(let i=0;i<N;i++) buf[i] = rnd();
  const s0 = Math.round(t0*SR), n = Math.round(dur*SR);
  for(let i=0;i<n && s0+i<out.length;i++){
    const k = i % N, nk = (i+1) % N;
    const v = buf[k];
    buf[k] = 0.996*0.5*(buf[k] + buf[nk]);
    const env = i < n-400 ? 1 : (n-i)/400;
    out[s0+i] += v*amp*env;
  }
}

async function runModel(samples){
  await tf.setBackend('cpu');
  const bp = new BasicPitch(loadModel());
  let F=[], O=[], C=[];
  await bp.evaluateModel(samples, (f,o,c)=>{ F=F.concat(f); O=O.concat(o); C=C.concat(c); }, ()=>{});
  const n=F.length, nb=F[0].length;
  const frames=new Float32Array(n*nb), onsets=new Float32Array(n*nb);
  F.forEach((r,i)=>frames.set(r,i*nb)); O.forEach((r,i)=>onsets.set(r,i*nb));
  return { n, nb, frames, onsets };
}

test('단음 리프: 음 높이·박 위치·타브', { timeout: 240000 }, async () => {
  const bpm = 100, p = 60/bpm, t0 = 0.3;
  const riff = [40, 43, 45, 47, 50, 52, 55, 57];       /* E2 G2 A2 B2 D3 E3 G3 A3 (8분음표) */
  const total = new Float32Array(Math.round((t0 + riff.length*p/2 + 1.2)*SR));
  riff.forEach((m,i)=>pluck(total, t0 + i*p/2, m, p/2, 0.6));
  const raw = await runModel(total);
  const notes = extractNotes(raw, { onset: 0.5, frame: 0.3 });
  const got = notes.filter(n => n.amp > 0.2).map(n => n.midi);
  /* 배음(옥타브 위) 오검출이 섞일 수 있으니 '원래 음이 순서대로 모두 나왔는지'로 본다 */
  let k = 0; for(const m of got){ if(m === riff[k]) k++; }
  console.log('검출', notes.map(n=>n.midi+'@'+n.start.toFixed(2)).join(' '));
  assert.ok(k >= riff.length - 1, `리프 ${riff.length}음 중 ${k}음만 순서대로 검출`);

  const beats = []; for(let i=0;i<20;i++) beats.push(t0 + i*p);
  const an = { beats, meter: 4, downbeat: 0, bpm, swing: false, duration: total.length/SR };
  const score = buildScore(notes.filter(n => n.amp > 0.2), an, { maxPoly: 1 });
  const first = score.measures[0].items.filter(it => !it.rest);
  /* 8분음표 격자(16분 격자에서 2칸 간격)에 정확히 놓였는지 */
  const slots = first.map(it => it.slot);
  console.log('마디1 위치', slots.join(','));
  assert.ok(slots.slice(0, 6).every((s, i) => s === i*2), '8분음표 위치가 격자에 맞지 않음: ' + slots);
  const tab = assignTab(score.events);
  const txt = asciiTab(score, tab);
  console.log(txt);
  assert.ok(Object.values(tab).every(ns => ns.every(n => n.fret >= 0 && n.fret <= 20)));
});
