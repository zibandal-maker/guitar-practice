/* BS-RoFormer용 STFT/iSTFT (torch.stft/istft와 같게: n_fft 2048, hop 512, 주기형 hann 창, center=True 반사 패딩, 정규화 없음).
   FFT와 STFT/iSTFT 구조는 elicwhite/bs-roformer-web (MIT, Copyright (c) 2026 Eli White)의 fft-radix2.js·stft-worker.js를 바탕으로 줄여 옮김.
   순수 함수, Node 테스트 대상. */
var N_FFT = 2048, HOP = 512, F_BINS = N_FFT/2 + 1;

var twiddleCache = {};
function getTwiddles(n){
  if(twiddleCache[n]) return twiddleCache[n];
  var wr = new Float64Array(n), wi = new Float64Array(n), off = 0;
  for(var size = 2; size <= n; size <<= 1){
    var half = size >> 1, step = -2*Math.PI/size;
    for(var k = 0; k < half; k++){ wr[off+k] = Math.cos(step*k); wi[off+k] = Math.sin(step*k); }
    off += half;
  }
  return (twiddleCache[n] = { wr: wr, wi: wi });
}

/* 제자리 복소 FFT, buf = [re0, im0, re1, im1, ...], n은 2의 거듭제곱 */
function fftInPlace(buf, n){
  var j = 0, i, a, b, t;
  for(i = 0; i < n; i++){
    if(i < j){ a = i << 1; b = j << 1; t = buf[a]; buf[a] = buf[b]; buf[b] = t; t = buf[a+1]; buf[a+1] = buf[b+1]; buf[b+1] = t; }
    var m = n >> 1; while(m >= 1 && j >= m){ j -= m; m >>= 1; } j += m;
  }
  var tw = getTwiddles(n), wr = tw.wr, wi = tw.wi, off = 0;
  for(var size = 2; size <= n; size <<= 1){
    var half = size >> 1;
    for(i = 0; i < n; i += size){
      for(var k = 0; k < half; k++){
        var c = wr[off+k], s = wi[off+k], ai = (i+k) << 1, bi = (i+k+half) << 1;
        var tr = buf[bi]*c - buf[bi+1]*s, ti = buf[bi]*s + buf[bi+1]*c;
        buf[bi] = buf[ai] - tr; buf[bi+1] = buf[ai+1] - ti; buf[ai] += tr; buf[ai+1] += ti;
      }
    }
    off += half;
  }
}

function hann(n){ var w = new Float32Array(n); for(var i = 0; i < n; i++) w[i] = 0.5*(1 - Math.cos(2*Math.PI*i/n)); return w; }
var WIN = hann(N_FFT);

function reflect(i, len){
  if(i >= 0 && i < len) return i;
  if(len === 1) return 0;
  var p = 2*(len - 1); i = ((i % p) + p) % p;
  return i < len ? i : p - i;
}

/* 채널들(각 Float32Array, 길이 같음) → { real, imag } 각 [C, F, T], T = floor(len/hop)+1 */
function stft(channels){
  var C = channels.length, len = channels[0].length, T = Math.floor(len/HOP) + 1, F = F_BINS, half = N_FFT/2;
  var real = new Float32Array(C*F*T), imag = new Float32Array(C*F*T), buf = new Float32Array(N_FFT*2);
  for(var c = 0; c < C; c++){
    var x = channels[c];
    for(var t = 0; t < T; t++){
      var st = t*HOP - half;
      for(var i = 0; i < N_FFT; i++){ buf[2*i] = x[reflect(st + i, len)] * WIN[i]; buf[2*i+1] = 0; }
      fftInPlace(buf, N_FFT);
      for(var k = 0; k < F; k++){ real[(c*F + k)*T + t] = buf[2*k]; imag[(c*F + k)*T + t] = buf[2*k+1]; }
    }
  }
  return { real: real, imag: imag, F: F, T: T };
}

var istftCache = {};
function istftTables(T){
  if(istftCache[T]) return istftCache[T];
  var padded = (T - 1)*HOP + N_FFT, ws = new Float32Array(padded), wInvN = new Float32Array(N_FFT), inv = new Float32Array(padded);
  for(var t = 0; t < T; t++) for(var i = 0; i < N_FFT; i++) ws[t*HOP + i] += WIN[i]*WIN[i];
  for(i = 0; i < N_FFT; i++) wInvN[i] = WIN[i] / N_FFT;
  for(i = 0; i < padded; i++) inv[i] = ws[i] > 1e-8 ? 1/ws[i] : 0;
  return (istftCache[T] = { padded: padded, wInvN: wInvN, inv: inv });
}

/* 한 (파트, 채널)의 스펙트럼 [F, T] (re, im 배열과 시작 위치) → 길이 length인 소리 */
function istftSlice(re, im, off, T, length){
  var F = F_BINS, tb = istftTables(T), out = new Float32Array(tb.padded), buf = new Float32Array(N_FFT*2), pad = N_FFT/2;
  for(var t = 0; t < T; t++){
    /* 역FFT = conj(FFT(conj(X))) / N, 실수부만 필요 */
    buf[0] = re[off + t]; buf[1] = -im[off + t];
    buf[(F-1)*2] = re[off + (F-1)*T + t]; buf[(F-1)*2 + 1] = -im[off + (F-1)*T + t];
    for(var k = 1; k < F - 1; k++){
      var idx = off + k*T + t, r = re[idx], ii = -im[idx];
      buf[2*k] = r; buf[2*k+1] = ii;
      var mi = N_FFT - k; buf[2*mi] = r; buf[2*mi+1] = -ii;
    }
    fftInPlace(buf, N_FFT);
    var st = t*HOP;
    for(var i = 0; i < N_FFT; i++) out[st + i] += buf[2*i] * tb.wInvN[i];
  }
  var y = new Float32Array(length);
  for(i = 0; i < length; i++) y[i] = out[pad + i] * tb.inv[pad + i];
  return y;
}

export { N_FFT, HOP, F_BINS, fftInPlace, stft, istftSlice };
