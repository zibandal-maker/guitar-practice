/* ========================================================================
   곡 박자 분석 (순수 함수 — 브라우저/워커/Node 공용)
   1) 온셋 엔벨로프: 로그 스펙트럼 플럭스 (전대역 + 저역)
   2) 템포: 엔벨로프 자기상관 + 120BPM 중심 로그-가우시안 사전확률
   3) 비트 추적: 동적계획법(Ellis 2007) → 템포가 흔들리는 라이브 녹음도 추종
   4) 다운비트(1박) · 세는 단위(4분/8분/16분) · 셔플(스윙) · 템포 안정성 추정
   결과(analysis)는 IndexedDB 트랙 레코드에 함께 저장된다.
   ======================================================================== */

var AN_VERSION = 1;
var AN_TARGET_SR = 11025;

/* 반경 2 FFT (in-place). re/im: Float64Array 길이 2^k */
function fftInPlace(re, im){
  var n = re.length, i, j, k, len;
  for(i=1, j=0; i<n; i++){
    var bit = n >> 1;
    for(; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if(i < j){ var tr=re[i]; re[i]=re[j]; re[j]=tr; var ti=im[i]; im[i]=im[j]; im[j]=ti; }
  }
  for(len=2; len<=n; len<<=1){
    var ang = -2*Math.PI/len, wr = Math.cos(ang), wi = Math.sin(ang);
    for(i=0; i<n; i+=len){
      var cr=1, ci=0;
      for(k=0; k<len/2; k++){
        var a=i+k, b=a+len/2;
        var xr = re[b]*cr - im[b]*ci, xi = re[b]*ci + im[b]*cr;
        re[b]=re[a]-xr; im[b]=im[a]-xi; re[a]+=xr; im[a]+=xi;
        var ncr = cr*wr - ci*wi; ci = cr*wi + ci*wr; cr = ncr;
      }
    }
  }
}

/* 모노 샘플을 약 11 kHz로 줄임 (정수배 평균 — 온셋 검출용이라 충분) */
function downsampleForAnalysis(samples, sr){
  var f = Math.max(1, Math.floor(sr / AN_TARGET_SR));
  if(f === 1) return { samples: samples, sr: sr };
  var n = Math.floor(samples.length / f), out = new Float32Array(n);
  for(var i=0; i<n; i++){
    var s = 0, base = i*f;
    for(var j=0; j<f; j++) s += samples[base+j];
    out[i] = s / f;
  }
  return { samples: out, sr: sr / f };
}

/* 온셋 엔벨로프. 프레임 ≈46ms, 홉 ≈11.6ms.
   env: 전대역 플럭스, low: ~220Hz 이하 플럭스(킥/베이스 → 1박 추정용). */
function onsetEnvelope(samples, sr){
  var frame = 512, hop = 128;
  while(frame * 2 <= sr * 0.06) { frame *= 2; hop *= 2; }
  var nFrames = Math.max(0, Math.floor((samples.length - frame) / hop) + 1);
  var half = frame / 2;
  var win = new Float64Array(frame);
  for(var i=0; i<frame; i++) win[i] = 0.5 - 0.5*Math.cos(2*Math.PI*i/(frame-1));
  var lowBin = Math.max(2, Math.round(220 / (sr / frame)));
  var re = new Float64Array(frame), im = new Float64Array(frame);
  var prev = new Float64Array(half), cur = new Float64Array(half);
  var prevL = new Float64Array(half), curL = new Float64Array(half);
  var env = new Float32Array(nFrames), low = new Float32Array(nFrames), lin = new Float32Array(nFrames);
  for(var f=0; f<nFrames; f++){
    var off = f*hop;
    for(i=0; i<frame; i++){ re[i] = samples[off+i]*win[i]; im[i] = 0; }
    fftInPlace(re, im);
    var flux = 0, lflux = 0, linflux = 0;
    for(var b=1; b<half; b++){
      var mag = Math.sqrt(re[b]*re[b] + im[b]*im[b]);
      var v = Math.log(1 + 100*mag);
      cur[b] = v; curL[b] = mag;
      var d = v - prev[b], dl = mag - prevL[b];
      if(f > 0){
        if(d > 0) flux += d;
        if(dl > 0){ linflux += dl; if(b <= lowBin) lflux += dl; }
      }
    }
    env[f] = flux; low[f] = lflux; lin[f] = linflux;
    var t = prev; prev = cur; cur = t;
    t = prevL; prevL = curL; curL = t;
  }
  /* 프레임 f의 플럭스 피크는 어택이 창의 약 2/3 지점을 지날 때 생김 → 시각 보정.
     (합성 킥·스네어·기타 스트로크로 측정한 값, tests/beat.test.mjs) */
  /* env: 로그 플럭스(템포·박 추적용, 셈여림에 둔감)
     low/lin: 선형 플럭스(저역/전대역) — 강박·약박의 세기 차이 비교용 */
  return { env: env, low: low, lin: lin, fps: sr / hop, t0: (frame/2 + 0.75*hop) / sr, hop: hop, sr: sr };
}

/* 국소 평균을 빼고 0 아래를 자른 뒤 표준편차로 정규화 */
function normalizeEnv(env, fps){
  var n = env.length, w = Math.max(1, Math.round(fps*0.5)), out = new Float32Array(n);
  var csum = new Float64Array(n+1);
  for(var i=0; i<n; i++) csum[i+1] = csum[i] + env[i];
  var s2 = 0, cnt = 0;
  for(i=0; i<n; i++){
    var a = Math.max(0, i-w), b = Math.min(n, i+w+1);
    var m = (csum[b]-csum[a]) / (b-a);
    var v = env[i] - m; out[i] = v > 0 ? v : 0;
    s2 += out[i]*out[i]; cnt++;
  }
  var sd = Math.sqrt(s2 / Math.max(1,cnt)) || 1;
  for(i=0; i<n; i++) out[i] /= sd;
  return out;
}

/* 템포 추정: 자기상관 + 로그 가우시안 가중 (중심 120BPM, 폭 1옥타브).
   bpmHint가 있으면 그 근처(±15%)에서만 찾는다(×2, ÷2 수동 보정용). */
function estimateTempo(onv, fps, bpmHint){
  var minBpm = 40, maxBpm = 240;
  if(bpmHint){ minBpm = bpmHint*0.85; maxBpm = bpmHint*1.15; }
  var minLag = Math.max(1, Math.floor(60*fps/maxBpm)), maxLag = Math.ceil(60*fps/minBpm);
  var n = onv.length; if(maxLag >= n) maxLag = n-1;
  var ac = new Float64Array(maxLag+2);
  for(var lag=minLag-1; lag<=maxLag+1 && lag<n; lag++){
    if(lag < 1) continue;
    var s = 0;
    for(var i=lag; i<n; i++) s += onv[i]*onv[i-lag];
    ac[lag] = s / (n - lag);
  }
  var best = -1, bestLag = minLag, sumW = 0, cntW = 0;
  for(lag=minLag; lag<=maxLag; lag++){
    var bpm = 60*fps/lag;
    var w = bpmHint ? 1 : Math.exp(-0.5*Math.pow(Math.log2(bpm/120)/1.0, 2));
    var score = w*ac[lag];
    sumW += score; cntW++;
    if(score > best){ best = score; bestLag = lag; }
  }
  /* 포물선 보간으로 소수 지연 */
  var l = bestLag, frac = 0;
  if(l > minLag && l < maxLag){
    var y0=ac[l-1], y1=ac[l], y2=ac[l+1], den = y0 - 2*y1 + y2;
    if(den < 0) frac = 0.5*(y0 - y2)/den;
    if(frac > 0.5 || frac < -0.5) frac = 0;
  }
  var period = l + frac;
  var mean = sumW / Math.max(1,cntW);
  return { period: period, bpm: 60*fps/period, peakRatio: mean > 0 ? best/mean : 0 };
}

/* 동적계획법 비트 추적 (Ellis 2007). period: 프레임 단위 */
function trackBeats(onv, period, tightness){
  tightness = tightness || 100;
  var n = onv.length; if(n < 4 || !(period > 1)) return [];
  /* 가우시안 평활(σ = period/32) */
  var sig = Math.max(1, period/32), rad = Math.ceil(sig*3);
  var g = []; for(var k=-rad; k<=rad; k++) g.push(Math.exp(-0.5*(k/sig)*(k/sig)));
  var local = new Float64Array(n);
  for(var i=0; i<n; i++){
    var s = 0;
    for(k=-rad; k<=rad; k++){ var j=i+k; if(j>=0 && j<n) s += onv[j]*g[k+rad]; }
    local[i] = s;
  }
  var cum = new Float64Array(n), back = new Int32Array(n);
  var lo = Math.round(period/2), hi = Math.round(period*2);
  for(i=0; i<n; i++){
    var bestv = -Infinity, bi = -1;
    for(var d=lo; d<=hi; d++){
      var p = i - d; if(p < 0) break;
      var lr = Math.log(d/period);
      var v = cum[p] - tightness*lr*lr;
      if(v > bestv){ bestv = v; bi = p; }
    }
    if(bi >= 0 && bestv > 0){ cum[i] = local[i] + bestv; back[i] = bi; }
    else { cum[i] = local[i]; back[i] = -1; }
  }
  /* 끝부분: 누적 점수 국소 최대 중 중앙값 절반 이상인 마지막 지점 */
  var peaks = [];
  for(i=1; i<n-1; i++) if(cum[i] >= cum[i-1] && cum[i] >= cum[i+1]) peaks.push(cum[i]);
  peaks.sort(function(a,b){return a-b;});
  var med = peaks.length ? peaks[Math.floor(peaks.length/2)] : 0;
  var last = n-1;
  for(i=n-1; i>=0; i--){
    if(cum[i] >= 0.5*med && (i===n-1 || cum[i] >= cum[i+1]) && (i===0 || cum[i] >= cum[i-1])){ last = i; break; }
  }
  var beats = [];
  for(i=last; i>=0; i=back[i]){ beats.push(i); if(back[i] < 0) break; }
  beats.reverse();
  return beats;
}

/* 비트 위치를 근처(±1.5홉) 온셋 피크로 미세 조정 (포물선 보간 → 홉보다 정밀) */
function refineBeat(onv, idx){
  var n = onv.length, bi = idx, bv = onv[idx] || 0;
  for(var k=-2; k<=2; k++){ var j=idx+k; if(j>0 && j<n-1 && onv[j] > bv){ bv=onv[j]; bi=j; } }
  if(bv <= 0.5) return idx;
  var y0=onv[bi-1]||0, y1=onv[bi], y2=onv[bi+1]||0, den=y0-2*y1+y2, frac=0;
  if(den < 0) frac = 0.5*(y0-y2)/den;
  if(frac > 0.5 || frac < -0.5) frac = 0;
  return bi + frac;
}

function median(arr){
  if(!arr.length) return 0;
  var a = arr.slice().sort(function(x,y){return x-y;});
  var m = Math.floor(a.length/2);
  return a.length % 2 ? a[m] : 0.5*(a[m-1]+a[m]);
}

/* 엔벨로프 값 샘플(가장 가까운 프레임 ±1 최대) */
function envAt(onv, fr){
  var i = Math.round(fr), v = 0;
  for(var k=-1; k<=1; k++){ var j=i+k; if(j>=0 && j<onv.length && onv[j] > v) v = onv[j]; }
  return v;
}

/* 짝수 번째 박과 홀수 번째 박의 평균 세기 비(약/강). 1에 가까우면 모든 박이 비슷 */
function alternationRatio(onv, frames){
  var a = 0, b = 0, ca = 0, cb = 0;
  for(var i=0; i<frames.length; i++){
    var v = envAt(onv, frames[i]);
    if(i % 2){ b += v; cb++; } else { a += v; ca++; }
  }
  if(!ca || !cb) return 1;
  a /= ca; b /= cb;
  var mx = Math.max(a, b);
  return mx > 0 ? Math.min(a, b)/mx : 1;
}

/* 1박(다운비트) 위상: 박자표 meter 기준, 저역 강세가 가장 큰 위상 */
function estimateDownbeat(beatFrames, lowv, onv, meter){
  var best = -1, phase = 0, scores = [];
  for(var p=0; p<meter; p++){
    var s = 0, c = 0;
    for(var i=p; i<beatFrames.length; i+=meter){ s += envAt(lowv, beatFrames[i]) + 0.3*envAt(onv, beatFrames[i]); c++; }
    var v = c ? s/c : 0; scores.push(v);
    if(v > best){ best = v; phase = p; }
  }
  var others = scores.filter(function(_,i){ return i!==phase; });
  var om = others.length ? others.reduce(function(a,b){return a+b;},0)/others.length : 0;
  return { phase: phase, strength: om > 0 ? best/om : 1 };
}

/* 박 사이 위치별 평균 세기 → 세는 단위 / 셔플 판단 */
function estimateFeel(beatFrames, onv){
  var fr = [0.25, 0.333, 0.5, 0.667, 0.75];
  var acc = [0,0,0,0,0], on = 0, cnt = 0;
  for(var i=0; i<beatFrames.length-1; i++){
    var a = beatFrames[i], d = beatFrames[i+1]-a;
    on += envAt(onv, a);
    for(var k=0; k<fr.length; k++) acc[k] += envAt(onv, a + d*fr[k]);
    cnt++;
  }
  if(!cnt) return { sub: 2, swing: false, s8: 0, s16: 0, s3: 0 };
  on /= cnt; for(k=0; k<acc.length; k++) acc[k] /= cnt;
  var base = Math.max(on, 1e-6);
  var s16 = (acc[0] + acc[4]) / 2 / base, s8 = acc[2] / base, s3 = acc[3] / base;
  var swing = (s3 > 0.35) && (acc[3] > acc[2]*1.4) && (acc[3] > acc[4]*1.2);
  var sub = 1;
  if(swing) sub = 3;
  else if(s16 > 0.45) sub = 4;
  else if(s8 > 0.4) sub = 2;
  return { sub: sub, swing: swing, s8: s8, s16: s16, s3: s3 };
}

/* 엔벨로프 객체(onsetEnvelope 결과) → 분석 결과.
   opts: { bpmHint, meter(기본 4), downbeatShift } */
function analyzeEnvelope(envObj, opts){
  opts = opts || {};
  var meter = opts.meter || 4;
  var fps = envObj.fps, t0 = envObj.t0;
  var onv = normalizeEnv(envObj.env, fps);
  var lowv = normalizeEnv(envObj.low, fps);
  var linv = envObj.lin ? normalizeEnv(envObj.lin, fps) : onv;
  var dur = envObj.env.length / fps;
  var tempo = estimateTempo(onv, fps, opts.bpmHint);
  var frames = trackBeats(onv, tempo.period, 100);
  /* 반박 오인 보정: 짝/홀 박 세기 차이가 크면(하이햇 8분을 박으로 잡은 경우) 템포를 절반으로 */
  if(!opts.bpmHint){
    var halfBpm = 60*fps/(tempo.period*2);
    var altAll = alternationRatio(linv, frames), altLow = alternationRatio(lowv, frames);
    /* 저역(킥·베이스·근음)까지 번갈아 약해질 때만 절반 → 매 박 킥(포 온 더 플로어)은 유지 */
    if(halfBpm >= 60 && altAll < 0.6 && altLow < 0.6){
      tempo = { period: tempo.period*2, bpm: halfBpm, peakRatio: tempo.peakRatio };
      frames = trackBeats(onv, tempo.period, 100);
    } else if(tempo.bpm < 80){
      /* 반대로 너무 느리게 잡힌 경우(2·4박 스네어 때문에 두 박을 한 박으로): 사이 박에도 저역이 고르게 있으면 두 배 */
      var fast = trackBeats(onv, tempo.period/2, 100);
      if(alternationRatio(lowv, fast) > 0.75){
        tempo = { period: tempo.period/2, bpm: tempo.bpm*2, peakRatio: tempo.peakRatio };
        frames = fast;
      }
    }
  }
  /* 앞뒤 무음 구간 정리: 첫 유의 온셋 이전 1박, 마지막 온셋 이후 1박까지만 */
  var firstOn = -1, lastOn = -1;
  for(var i=0; i<onv.length; i++) if(onv[i] > 1.5){ if(firstOn<0) firstOn=i; lastOn=i; }
  if(firstOn >= 0){
    frames = frames.filter(function(f){ return f >= firstOn - tempo.period*0.5 && f <= lastOn + tempo.period*0.5; });
  }
  var refined = frames.map(function(f){ return refineBeat(onv, f); });
  var beats = refined.map(function(f){ return Math.max(0, f/fps + t0); });
  /* 비트 근처 온셋 존재 비율 → 신뢰도 */
  var hit = 0;
  for(i=0; i<frames.length; i++) if(envAt(onv, frames[i]) > 1.0) hit++;
  var hitRatio = frames.length ? hit/frames.length : 0;
  /* 템포 통계 */
  var ibis = [];
  for(i=1; i<beats.length; i++) ibis.push(beats[i]-beats[i-1]);
  var medIbi = median(ibis) || (tempo.period/fps);
  var bpm = 60 / medIbi;
  var localBpm = [];
  for(i=0; i+8<beats.length; i+=4){ localBpm.push(60*8/(beats[i+8]-beats[i])); }
  var lbMin = localBpm.length ? Math.min.apply(null, localBpm) : bpm;
  var lbMax = localBpm.length ? Math.max.apply(null, localBpm) : bpm;
  var lbMean = localBpm.length ? localBpm.reduce(function(a,b){return a+b;},0)/localBpm.length : bpm;
  var lbSd = 0;
  if(localBpm.length){ for(i=0;i<localBpm.length;i++) lbSd += Math.pow(localBpm[i]-lbMean,2); lbSd = Math.sqrt(lbSd/localBpm.length); }
  var db = estimateDownbeat(refined, lowv, linv, meter);
  var phase = (db.phase + (opts.downbeatShift||0)) % meter;
  var feel = estimateFeel(refined, onv);
  var conf = (hitRatio > 0.7 && tempo.peakRatio > 1.5) ? "high" : (hitRatio > 0.45 ? "mid" : "low");
  return {
    v: AN_VERSION,
    bpm: Math.round(bpm*10)/10,
    beats: beats.map(function(t){ return Math.round(t*10000)/10000; }),
    meter: meter,
    downbeat: phase,
    downbeatStrength: Math.round(db.strength*100)/100,
    sub: feel.sub, swing: feel.swing,
    tempoMin: Math.round(lbMin), tempoMax: Math.round(lbMax),
    tempoSdPct: Math.round(lbSd/Math.max(1,lbMean)*1000)/10,
    hitRatio: Math.round(hitRatio*100)/100,
    confidence: conf,
    duration: Math.round(dur*10)/10,
    analyzedAt: Date.now()
  };
}

/* 모노 샘플 → 분석 결과 (워커/메인 공용) */
function analyzeSamples(samples, sr, opts){
  var ds = downsampleForAnalysis(samples, sr);
  var envObj = onsetEnvelope(ds.samples, ds.sr);
  return { analysis: analyzeEnvelope(envObj, opts), envObj: envObj };
}

/* ---------------- 박자 격자 유틸 ---------------- */

/* t 이하 마지막 비트 인덱스 (없으면 -1) */
function beatIndexAt(beats, t){
  var lo = 0, hi = beats.length-1, ans = -1;
  while(lo <= hi){ var m = (lo+hi)>>1; if(beats[m] <= t){ ans = m; lo = m+1; } else hi = m-1; }
  return ans;
}

/* 비트 i의 길이(마지막 비트는 앞 간격으로 외삽) */
function beatLen(beats, i){
  if(beats.length < 2) return 0.5;
  if(i < 0) return beats[1]-beats[0];
  if(i >= beats.length-1) return beats[beats.length-1]-beats[beats.length-2];
  return beats[i+1]-beats[i];
}

/* 곡 시각 t의 박 위치(소수). 예: 12.5 = 13번째 비트의 '&' */
function beatPosAt(beats, t){
  if(!beats.length) return 0;
  var i = beatIndexAt(beats, t);
  if(i < 0){ var L0 = beatLen(beats, -1); return (t - beats[0]) / L0; }
  return i + (t - beats[i]) / beatLen(beats, i);
}

/* 박 위치(소수) → 곡 시각 */
function timeAtBeatPos(beats, pos){
  if(!beats.length) return 0;
  var i = Math.floor(pos), f = pos - i;
  if(i < 0) return beats[0] + pos*beatLen(beats, -1);
  if(i >= beats.length-1){ var L = beatLen(beats, beats.length-1); return beats[beats.length-1] + (pos-(beats.length-1))*L; }
  return beats[i] + f*beatLen(beats, i);
}

/* 가장 가까운 격자점. sub: 1(4분) 2(8분) 3(셋잇단/셔플) 4(16분).
   반환: { gridT, errSec(곡 시간), beatIdx, subIdx } */
function nearestGrid(beats, t, sub){
  sub = sub || 1;
  var pos = beatPosAt(beats, t);
  var gp = Math.round(pos*sub)/sub;
  var gridT = timeAtBeatPos(beats, gp);
  var bi = Math.floor(gp + 1e-9);
  var si = Math.round((gp - bi)*sub);
  return { gridT: gridT, errSec: t - gridT, beatIdx: bi, subIdx: si };
}

/* 비트 인덱스 → 마디 번호(1부터, 못갖춘마디는 0)와 박 번호(1..meter) */
function barBeatOf(beatIdx, downbeat, meter){
  var k = beatIdx - downbeat;
  var bar = Math.floor(k/meter) + 1;
  var b = ((k % meter) + meter) % meter + 1;
  return { bar: bar, beat: b };
}

/* 세는 말 */
var COUNT_SYL = { 1:[""], 2:["","&"], 3:["","트","리"], 4:["","e","&","a"] };
function countSyllable(beatNum, subIdx, sub){
  if(subIdx === 0) return String(beatNum);
  var syl = COUNT_SYL[sub] || COUNT_SYL[2];
  return syl[subIdx] || "";
}
function countPattern(meter, sub, swing){
  var out = [];
  for(var b=1; b<=meter; b++){
    if(swing) out.push(b + " (&)");
    else if(sub === 4) out.push(b + " e & a");
    else if(sub === 3) out.push(b + " 트 리");
    else if(sub === 2) out.push(b + " &");
    else out.push(String(b));
  }
  return out.join("  ");
}

/* 연습 가이드: 세는 법, 추천 시작 속도, 팁 */
function practiceGuide(an){
  if(!an) return null;
  var tips = [];
  var startPct = an.bpm < 90 ? 80 : (an.bpm < 120 ? 70 : (an.bpm < 150 ? 60 : 50));
  if(an.sub === 4) startPct -= 10;
  if(an.swing) tips.push("셔플(스윙) 리듬입니다. 한 박을 셋으로 나눠 '1 – a'처럼, 뒷박(&)을 늦게 치세요.");
  else if(an.sub === 4) tips.push("16분음표 움직임이 많습니다. '1 e & a'로 세면서 팔을 16분으로 계속 흔드세요.");
  else if(an.sub === 2) tips.push("8분음표 기반입니다. '1 & 2 &'로 세며 다운·업 스트로크를 번갈아 치세요.");
  else tips.push("4분음표 위주입니다. 발로 박을 밟으면서 1박마다 맞춰 보세요.");
  if(an.tempoSdPct > 3) tips.push("템포가 곡 안에서 " + an.tempoMin + "~" + an.tempoMax + " BPM으로 흔들립니다(라이브 연주 느낌). 메트로놈보다 곡 박자 클릭을 따라가세요.");
  else tips.push("템포가 일정합니다(" + an.bpm + " BPM). 고정 메트로놈으로 따로 연습해도 그대로 적용됩니다.");
  if(an.confidence === "low") tips.push("박이 뚜렷하지 않은 곡이라 분석이 틀릴 수 있습니다. 클릭을 들어 보고 ×2 · ÷2 · 1박 이동으로 맞추세요.");
  startPct = Math.max(40, Math.min(100, Math.round(startPct/5)*5));
  return {
    count: countPattern(an.meter, an.sub, an.swing),
    startPct: startPct,
    startBpm: Math.round(an.bpm*startPct/100),
    tips: tips
  };
}

/* ---------------- 타이밍 점수 ---------------- */
/* hits: [{errMs, beatInBar}] → 요약 */
function summarizeHits(hits, meter){
  var n = hits.length;
  if(!n) return null;
  var sum = 0, abs = 0, g25 = 0, g50 = 0, early = 0, late = 0;
  var per = []; for(var b=0; b<(meter||4); b++) per.push({ s:0, c:0 });
  for(var i=0; i<n; i++){
    var x = hits[i].errMs; sum += x; abs += Math.abs(x);
    if(Math.abs(x) <= 25) g25++;
    if(Math.abs(x) <= 50) g50++;
    if(x < -25) early++; else if(x > 25) late++;
    var bb = (hits[i].beatInBar||1) - 1;
    if(per[bb]){ per[bb].s += x; per[bb].c++; }
  }
  var mean = sum/n, sd = 0;
  for(i=0; i<n; i++) sd += Math.pow(hits[i].errMs-mean, 2);
  sd = Math.sqrt(sd/n);
  var advice;
  if(n < 8) advice = "조금 더 쳐 보세요 (8번 이상이면 분석합니다).";
  else if(Math.abs(mean) > 20 && sd < 35) advice = "평균 " + Math.abs(Math.round(mean)) + "ms " + (mean > 0 ? "늦습니다. 박보다 살짝 앞서 친다는 느낌으로 당기세요." : "빠릅니다. 서두르지 말고 클릭을 듣고 기다렸다 치세요.");
  else if(sd > 40) advice = "들쭉날쭉합니다(편차 " + Math.round(sd) + "ms). 속도를 5~10% 낮춰 안정시킨 뒤 올리세요.";
  else if(g25/n > 0.8) advice = "아주 정확합니다. 속도를 5% 올려도 좋습니다.";
  else advice = "괜찮습니다. 지금 속도로 몇 번 더 반복해 ±25ms 안을 80% 이상으로 만드세요.";
  return {
    n: n,
    meanMs: Math.round(mean),
    sdMs: Math.round(sd),
    meanAbsMs: Math.round(abs/n),
    pct25: Math.round(g25/n*100),
    pct50: Math.round(g50/n*100),
    early: early, late: late,
    perBeat: per.map(function(p){ return p.c ? Math.round(p.s/p.c) : null; }),
    advice: advice
  };
}

export {
  AN_VERSION, fftInPlace, downsampleForAnalysis, onsetEnvelope, normalizeEnv, estimateTempo, trackBeats,
  analyzeEnvelope, analyzeSamples, median,
  beatIndexAt, beatLen, beatPosAt, timeAtBeatPos, nearestGrid, barBeatOf, countSyllable, countPattern,
  practiceGuide, summarizeHits
};
