/* 피아노 채보 모델(ByteDance/Kong 고해상도 피아노 채보) 출력 → 음표 목록.
   원 구현: piano_transcription_inference (Qiuqiang Kong, MIT 라이선스)의 후처리를 JS로 옮김.
   순수 함수, Node 테스트 대상. 행렬은 프레임 우선(Float32Array, frames × 88)으로 다룬다. */

var SR = 16000, FPS = 100, SEG_SAMPLES = 160000, SEG_FRAMES = 1001, KEYS = 88, BEGIN_NOTE = 21;
var DEFAULT_TH = { onset: 0.3, offset: 0.3, frame: 0.1, pedalOffset: 0.2 };

/* 오디오를 10초 조각으로 자르고 절반씩 겹친다 (원 구현과 동일하게 끝을 0으로 채움) */
function enframe(audio){
  var padLen = Math.max(SEG_SAMPLES, Math.ceil(audio.length / SEG_SAMPLES) * SEG_SAMPLES);
  var hop = SEG_SAMPLES / 2, segs = [];
  for(var p = 0; p + SEG_SAMPLES <= padLen; p += hop){
    var s = new Float32Array(SEG_SAMPLES);
    var end = Math.min(audio.length, p + SEG_SAMPLES);
    if(end > p) s.set(audio.subarray(p, end), 0);
    segs.push(s);
  }
  return segs;
}

/* 조각별 출력(각각 SEG_FRAMES × C) → 이어 붙인 하나의 행렬. 겹친 부분은 가운데 절반만 쓴다. */
function deframe(segOuts, C){
  var N = segOuts.length;
  if(N === 1) return segOuts[0].slice();
  var F = SEG_FRAMES - 1, q = F / 4, parts = [];   /* 마지막 프레임은 버림 → 1000 */
  for(var i = 0; i < N; i++){
    var a = i === 0 ? 0 : q, b = i === N - 1 ? F : 3*q;
    parts.push(segOuts[i].subarray(a*C, b*C));
  }
  var len = 0; parts.forEach(function(p){ len += p.length; });
  var out = new Float32Array(len), off = 0;
  parts.forEach(function(p){ out.set(p, off); off += p.length; });
  return out;
}

function isMonotonicNeighbour(x, n, nb, C, k){
  for(var i = 0; i < nb; i++){
    if(x[(n-i)*C+k] < x[(n-i-1)*C+k]) return false;
    if(x[(n+i)*C+k] < x[(n+i+1)*C+k]) return false;
  }
  return true;
}

/* 회귀 출력 → 0/1 표시 + 프레임 안 미세 위치(shift) */
function binarize(reg, frames, C, threshold, nb){
  var bin = new Uint8Array(frames*C), shift = new Float32Array(frames*C);
  for(var k = 0; k < C; k++){
    for(var n = nb; n < frames - nb; n++){
      var v = reg[n*C+k];
      if(v > threshold && isMonotonicNeighbour(reg, n, nb, C, k)){
        bin[n*C+k] = 1;
        var xm = reg[(n-1)*C+k], xp = reg[(n+1)*C+k], den, s;
        if(xm > xp){ den = v - xp; s = den ? (xp - xm) / den / 2 : 0; }
        else{ den = v - xm; s = den ? (xp - xm) / den / 2 : 0; }
        shift[n*C+k] = isFinite(s) ? s : 0;
      }
    }
  }
  return { bin: bin, shift: shift };
}

function T(x){ return x !== null && x !== 0; } /* 파이썬 'if x:'와 같게 */

/* 건반 하나: [bgn, fin, onsetShift, offsetShift, velocity] 목록 */
function detectKey(o, k, frames, C, frameTh){
  var out = [], bgn = null, fd = null, oc = null, fin;
  function at(arr, i){ return arr[i*C+k]; }
  for(var i = 0; i < frames; i++){
    if(at(o.onset, i) === 1){
      if(T(bgn)){
        fin = Math.max(i - 1, 0);
        out.push([bgn, fin, at(o.onsetShift, bgn), 0, at(o.velocity, bgn)]);
        fd = null; oc = null;
      }
      bgn = i;
    }
    if(T(bgn) && i > bgn){
      if(at(o.frame, i) <= frameTh && !T(fd)) fd = i;
      if(at(o.offset, i) === 1 && !T(oc)) oc = i;
      if(T(fd)){
        fin = (T(oc) && oc - bgn > fd - oc) ? oc : fd;
        out.push([bgn, fin, at(o.onsetShift, bgn), at(o.offsetShift, fin), at(o.velocity, bgn)]);
        bgn = null; fd = null; oc = null;
      }
      if(T(bgn) && (i - bgn >= 600 || i === frames - 1)){
        fin = i;
        out.push([bgn, fin, at(o.onsetShift, bgn), at(o.offsetShift, fin), at(o.velocity, bgn)]);
        bgn = null; fd = null; oc = null;
      }
    }
  }
  return out;
}

/* 서스테인 페달 구간 (선택: 모델에 페달 출력이 있을 때) */
function detectPedal(frame, offBin, offShift, frames){
  var out = [], bgn = null, fd = null, oc = null, th = 0.5;
  for(var i = 1; i < frames; i++){
    if(frame[i] >= th && frame[i] > frame[i-1] && !T(bgn)) bgn = i;
    if(T(bgn) && i > bgn){
      if(frame[i] <= th && !T(fd)) fd = i;
      if(offBin[i] === 1 && !T(oc)) oc = i;
      if(T(oc)){ out.push([bgn, oc, 0, offShift[oc]]); bgn = null; fd = null; oc = null; }
      if(T(fd) && i - fd >= 10){ out.push([bgn, fd, 0, offShift[fd]]); bgn = null; fd = null; oc = null; }
    }
  }
  return out.map(function(t){ return { start: (t[0]+t[2])/FPS, end: (t[1]+t[3])/FPS }; });
}

/* raw: { frames, regOnset, regOffset, frame, velocity (각 frames×88), pedalFrame?, regPedalOffset? (frames) }
   th: { onset, offset, frame } → { notes:[{start, dur, midi, amp, vel}], pedals:[{start,end}] }
   amp는 기존 기타 채보 코드와 맞추려고 0~1로 둔 세기(=velocity) */
function postprocess(raw, th){
  th = Object.assign({}, DEFAULT_TH, th || {});
  var F = raw.frames, C = KEYS;
  var on = binarize(raw.regOnset, F, C, th.onset, 2);
  var off = binarize(raw.regOffset, F, C, th.offset, 4);
  var o = { onset: on.bin, onsetShift: on.shift, offset: off.bin, offsetShift: off.shift, frame: raw.frame, velocity: raw.velocity };
  var notes = [];
  for(var k = 0; k < C; k++){
    detectKey(o, k, F, C, th.frame).forEach(function(t){
      var s = (t[0] + t[2]) / FPS, e = (t[1] + t[3]) / FPS;
      notes.push({ start: s, dur: Math.max(0.02, e - s), midi: k + BEGIN_NOTE, amp: t[4], vel: Math.round(t[4]*128) });
    });
  }
  notes.sort(function(a, b){ return a.start - b.start || a.midi - b.midi; });
  var pedals = [];
  if(raw.pedalFrame && raw.regPedalOffset){
    var po = binarize(raw.regPedalOffset, F, 1, th.pedalOffset, 4);
    pedals = detectPedal(raw.pedalFrame, po.bin, po.shift, F);
  }
  return { notes: notes, pedals: pedals };
}

/* 22.05kHz 등 → 16kHz (선형 보간, 앞단 간단한 저역 통과) */
function resampleTo16k(x, sr){
  if(sr === SR) return x;
  var ratio = sr / SR, n = Math.floor(x.length / ratio), out = new Float32Array(n);
  /* 내릴 때는 3탭 평균으로 살짝 거른 뒤 보간 */
  var y = x;
  if(ratio > 1){
    y = new Float32Array(x.length);
    for(var i = 0; i < x.length; i++){ y[i] = (x[Math.max(0,i-1)] + 2*x[i] + x[Math.min(x.length-1,i+1)]) / 4; }
  }
  for(var j = 0; j < n; j++){
    var p = j * ratio, i0 = Math.floor(p), f = p - i0, a = y[i0], b = y[Math.min(y.length-1, i0+1)];
    out[j] = a + (b - a) * f;
  }
  return out;
}

export { SR, FPS, SEG_SAMPLES, SEG_FRAMES, KEYS, BEGIN_NOTE, DEFAULT_TH, enframe, deframe, binarize, detectKey, detectPedal, postprocess, resampleTo16k };
