/* ========================================================================
   기타 줄 소리 합성 — 확장 카플러스-스트롱(Karplus-Strong)
   예전 솔로/지판 소리는 삼각파 오실레이터 하나라 "삐-" 하는 전자음이었다.
   여기서는 실제 줄처럼: 피크로 튕긴 잡음 → 줄 길이만큼의 지연 루프 → 루프를 돌 때마다
   고음부터 빨리 사라지는 감쇠. 음정은 분수 지연(올패스)으로 맞춰 고음에서도 정확하다.
   - renderPluck(): 순수 계산 (테스트 가능). 음 하나를 Float32Array로 만든다.
   - playPluck(): Web Audio로 재생. 벤딩·슬라이드·비브라토는 buffer source의 detune(센트)로.
   ======================================================================== */
import { seededRandom } from './audioEngine.js';

var OPEN_MIDI = [40, 45, 50, 55, 59, 64]; /* 6번줄 E2 ~ 1번줄 E4 */

function midiToFreq(m){ return 440 * Math.pow(2, (m - 69) / 12); }
function stringFretFreq(s, f){ return midiToFreq(OPEN_MIDI[s] + f); }

/* opts: sampleRate, freq, seconds, bright(0~1 피킹 밝기), pickPos(0~0.5 브리지에서의 위치),
         t60(초, 저음 기준 지속), damp(뮤트: 아주 짧게), seed */
function renderPluck(opts){
  var sr = opts.sampleRate || 44100;
  var f = opts.freq;
  var sec = opts.seconds || 2.5;
  var bright = opts.bright == null ? 0.65 : opts.bright;
  var pickPos = opts.pickPos == null ? 0.14 : opts.pickPos;
  var total = Math.max(1, Math.floor(sr * sec));
  var out = new Float32Array(total);

  /* 주기(샘플). 평균 필터가 0.5샘플 늦추므로 그만큼 빼고, 남는 분수는 올패스로 */
  var N = sr / f;
  var L = Math.floor(N - 0.5);
  var dFrac = N - 0.5 - L;
  if(dFrac < 0.1){ L -= 1; dFrac += 1; }
  if(L < 2){ L = 2; dFrac = 0.5; }
  var C = (1 - dFrac) / (1 + dFrac);

  /* 지속시간: 저음은 길게, 고음은 짧게 (실제 기타 경향). 뮤트면 아주 짧게 */
  var t60 = opts.damp ? 0.06 : (opts.t60 || 3.2) * Math.pow(110 / f, 0.35);
  t60 = Math.max(0.05, Math.min(6, t60));
  var gPeriod = Math.pow(10, -3 / (t60 * f));            /* 한 바퀴당 남는 비율 */
  var avgMag = Math.abs(Math.cos(Math.PI * f / sr));      /* 평균 필터가 기음에서 깎는 양 */
  var rho = Math.min(0.99995, gPeriod / Math.max(1e-6, avgMag));

  /* 들뜸(피크 잡음): 밝기만큼 저역 통과 + 피크 위치 콤(그 위치의 배음이 빠진다) */
  var rnd = seededRandom(opts.seed || Math.round(f * 1000));
  var exLen = L + 1;
  var ex = new Float32Array(exLen);
  var a = 0.15 + 0.8 * bright, lp = 0, mean = 0, i;
  for(i = 0; i < exLen; i++){ lp += a * ((rnd() * 2 - 1) - lp); ex[i] = lp; mean += lp; }
  mean /= exLen;
  for(i = 0; i < exLen; i++) ex[i] -= mean;              /* 직류 성분 제거 */
  var pd = Math.max(1, Math.round(pickPos * exLen));
  var ex2 = new Float32Array(exLen);
  for(i = 0; i < exLen; i++) ex2[i] = ex[i] - (i >= pd ? ex[i - pd] : 0);
  var peak = 0;
  for(i = 0; i < exLen; i++) peak = Math.max(peak, Math.abs(ex2[i]));
  if(peak > 0) for(i = 0; i < exLen; i++) ex2[i] /= peak;

  /* 루프 */
  var ring = new Float32Array(L);
  var p = 0, prev = 0, apX = 0, apY = 0;
  var S = opts.damp ? 0.8 : 0.5;  /* 평균 필터 기울기: 클수록 어둡게 */
  for(var n = 0; n < total; n++){
    var v = ring[p];
    out[n] = v;
    var filt = rho * ((1 - S) * v + S * prev); prev = v;
    var ap = C * filt + apX - C * apY; apX = filt; apY = ap;
    ring[p] = ap + (n < exLen ? ex2[n] : 0);
    p++; if(p >= L) p = 0;
  }
  /* 끝 20ms 페이드(잘림 잡음 방지) */
  var fade = Math.min(total, Math.floor(sr * 0.02));
  for(i = 0; i < fade; i++) out[total - 1 - i] *= i / fade;
  return out;
}

/* ---------------- Web Audio 재생 ---------------- */
var bufCache = {};
var bodyChains = typeof WeakMap !== "undefined" ? new WeakMap() : null;

function pluckBuffer(ctx, freq, damp){
  var key = ctx.sampleRate + ":" + Math.round(freq * 100) + ":" + (damp ? 1 : 0);
  if(bufCache[key]) return bufCache[key];
  var data = renderPluck({ sampleRate: ctx.sampleRate, freq: freq, seconds: damp ? 0.25 : 3, damp: damp });
  var b = ctx.createBuffer(1, data.length, ctx.sampleRate);
  if(b.copyToChannel) b.copyToChannel(data, 0); else b.getChannelData(0).set(data);
  bufCache[key] = b;
  return b;
}

/* 기타 몸통 느낌: 저역 공명 살짝 + 고역 정리. 목적지(dest)마다 하나만 만든다 */
function bodyChain(ctx, dest){
  var map = bodyChains;
  var byDest = map ? map.get(dest) : null;
  if(byDest) return byDest;
  var low = ctx.createBiquadFilter(); low.type = "peaking"; low.frequency.value = 180; low.Q.value = 1.1; low.gain.value = 4;
  var mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.frequency.value = 2400; mid.Q.value = 0.9; mid.gain.value = 2;
  var top = ctx.createBiquadFilter(); top.type = "lowpass"; top.frequency.value = 6000; top.Q.value = 0.5;
  low.connect(mid); mid.connect(top); top.connect(dest);
  if(map) map.set(dest, low);
  return low;
}

/* opts: freq, t(시작 오디오 시각), dur(초), gain, damp(뮤트), detune([{t,cents,ramp}]),
         vibrato(센트 깊이), dest */
function playPluck(ctx, opts){
  if(!ctx) return null;
  var dest = opts.dest || ctx.destination;
  var src = ctx.createBufferSource();
  src.buffer = pluckBuffer(ctx, opts.freq, !!opts.damp);
  var g = ctx.createGain();
  var t = opts.t, dur = Math.max(0.05, opts.dur || 0.5);
  var peak = opts.gain == null ? 0.5 : opts.gain;
  g.gain.setValueAtTime(peak, t);
  /* 다음 음이 오기 전에 손가락으로 줄을 놓는 느낌의 짧은 릴리스 */
  var end = t + Math.min(dur, src.buffer.duration - 0.03);
  g.gain.setValueAtTime(peak, Math.max(t, end - 0.001));
  g.gain.exponentialRampToValueAtTime(0.0008, end + 0.06);
  if(src.detune){
    src.detune.setValueAtTime(0, t);
    (opts.detune || []).forEach(function(d){
      if(d.ramp) src.detune.linearRampToValueAtTime(d.cents, d.t);
      else src.detune.setValueAtTime(d.cents, d.t);
    });
    if(opts.vibrato){
      var lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 5.5; lg.gain.setValueAtTime(0, t);
      lg.gain.linearRampToValueAtTime(opts.vibrato, t + Math.min(0.25, dur * 0.4));
      lfo.connect(lg); lg.connect(src.detune);
      lfo.start(t); lfo.stop(end + 0.08);
    }
  }
  src.connect(g); g.connect(bodyChain(ctx, dest));
  src.start(t); src.stop(end + 0.08);
  return src;
}

/* 주법(art) → 피치 움직임. 솔로 재생과 지판 소리가 같은 해석을 쓴다 */
function articulation(art, t, dur){
  var bendT = Math.min(0.18, dur * 0.5);
  switch(art){
    case "b":  return { detune: [{ t: t + bendT, cents: 200, ramp: true }] };
    case "hb": return { detune: [{ t: t + Math.min(0.15, dur * 0.5), cents: 100, ramp: true }] };
    case "br": return { detune: [{ t: t + bendT, cents: 200, ramp: true }, { t: t + Math.max(bendT + 0.05, dur * 0.6), cents: 200 }, { t: t + Math.max(bendT + 0.15, dur * 0.85), cents: 0, ramp: true }] };
    case "pb": return { detune: [{ t: t, cents: 200 }, { t: t + dur * 0.6, cents: 0, ramp: true }], soft: true };
    case "r":  return { detune: [{ t: t, cents: 200 }, { t: t + Math.min(0.12, dur * 0.4), cents: 0, ramp: true }] };
    case "/":  return { detune: [{ t: t, cents: -200 }, { t: t + 0.07, cents: 0, ramp: true }], soft: true };
    case "\\": return { detune: [{ t: t, cents: 200 }, { t: t + 0.07, cents: 0, ramp: true }], soft: true };
    case "~":  return { vibrato: 28 };
    case "h": case "p": case "t": return { soft: true };
    case "x":  return { damp: true };
    default:   return {};
  }
}

export { renderPluck, playPluck, articulation, stringFretFreq, midiToFreq, OPEN_MIDI };
