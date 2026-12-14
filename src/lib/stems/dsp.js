/* 파트 분리용 순수 DSP 유틸 (브라우저·Node 공용, 테스트 대상)
   - planChunks: 모델 고정 길이(SEG) 구간 계획 + 겹침
   - fadeWeight: 겹침 구간 선형 페이드 가중치 (첫 구간은 페이드인 없음, 마지막은 페이드아웃 없음)
   - OverlapAdder: 구간 출력을 차례로 받아, 겹침이 끝난 부분만 22.05kHz Int16으로 확정 (메모리 절약)
   - halfband: 44.1k → 22.05k 저역통과 + 1/2 다운샘플 */

var STEM_NAMES = ["drums", "bass", "other", "vocals", "guitar", "piano"]; /* htdemucs_6s 출력 순서 */
var SEG = 343980;          /* 7.8초 @44.1kHz (ONNX 입력 길이 고정) */
var OVERLAP = SEG >> 2;    /* 25% 겹침 (demucs 기본값) */

function planChunks(total, seg, overlap){
  seg = seg || SEG; overlap = (overlap == null) ? (seg >> 2) : overlap;
  var stride = seg - overlap, out = [];
  if(total <= 0) return out;
  for(var s = 0; ; s += stride){
    var len = Math.min(seg, total - s);
    out.push({ start: s, len: len, first: s === 0, last: s + seg >= total });
    if(s + seg >= total) break;
  }
  return out;
}

/* 구간 안 위치 i의 가중치. 이웃 구간과 겹치는 앞/뒤 overlap 샘플만 선형 페이드 */
function fadeWeight(i, len, overlap, first, last){
  var w = 1;
  if(!first && i < overlap) w = (i + 0.5) / overlap;
  if(!last && i >= len - overlap) w = Math.min(w, (len - i - 0.5) / overlap);
  return w;
}

/* 44.1k → 22.05k 하프밴드 FIR (31탭 윈도 sinc, 차단 ~10kHz) */
var HB = (function(){
  var N = 31, c = (N-1)/2, h = new Float32Array(N), s = 0;
  for(var n=0; n<N; n++){
    var x = n - c, fc = 0.23; /* 정규화 차단주파수 (fs=1 기준), 0.25가 나이퀴스트/2 */
    var sinc = x === 0 ? 2*fc : Math.sin(2*Math.PI*fc*x)/(Math.PI*x);
    var win = 0.42 - 0.5*Math.cos(2*Math.PI*n/(N-1)) + 0.08*Math.cos(4*Math.PI*n/(N-1)); /* Blackman */
    h[n] = sinc*win; s += h[n];
  }
  for(n=0; n<N; n++) h[n] /= s;
  return h;
})();

/* src(44.1k) → dst(22.05k). srcOffset은 전체 곡 기준 시작 샘플(짝수 정렬 유지용) */
function halfband(src, dstLen){
  var N = HB.length, c = (N-1) >> 1, n = src.length;
  dstLen = dstLen == null ? (n >> 1) : dstLen;
  var dst = new Float32Array(dstLen);
  for(var k=0; k<dstLen; k++){
    var ctr = 2*k, acc = 0;
    for(var j=0; j<N; j++){
      var idx = ctr + j - c;
      if(idx >= 0 && idx < n) acc += HB[j]*src[idx];
    }
    dst[k] = acc;
  }
  return dst;
}

function toI16(x){ var v = Math.round(x*32767); return v > 32767 ? 32767 : (v < -32768 ? -32768 : v); }

/* 구간 출력(44.1k, 스템×채널) → 겹침 합산 → 22.05k Int16 스템 배열.
   전체 길이의 float 버퍼를 만들지 않고, 겹침 꼬리(overlap 샘플)만 들고 간다. */
function OverlapAdder(total, nStems, nCh, overlap){
  this.total = total; this.nStems = nStems; this.nCh = nCh; this.overlap = overlap;
  this.outLen = Math.ceil(total / 2);
  this.out = [];
  for(var s=0; s<nStems; s++){ var chs = []; for(var c=0; c<nCh; c++) chs.push(new Int16Array(this.outLen)); this.out.push(chs); }
  this.acc = null;      /* 확정 전 44.1k float 누적: [stem][ch] Float32Array */
  this.accStart = 0;    /* acc[0]의 곡 위치 */
  this.written = 0;     /* 44.1k 기준 확정된 샘플 수 */
  this.tailPad = 32;    /* 필터 가장자리용 여유 */
}
/* get(stem, ch, i): 구간 출력 접근자 (이미 가중치 미적용 원값). 구간은 반드시 순서대로 */
OverlapAdder.prototype.add = function(chunk, get){
  var s, c, i, ov = this.overlap;
  var keepFrom = chunk.last ? chunk.start + chunk.len : Math.max(chunk.start, chunk.start + chunk.len - ov); /* 다음 구간과 겹치는 시작점 */
  /* 새 누적 버퍼: [accStart(=이전 미확정 시작) .. chunk 끝] */
  var newStart = this.acc ? this.accStart : chunk.start;
  var newEnd = chunk.start + chunk.len, newLen = newEnd - newStart;
  var acc = [];
  for(s=0; s<this.nStems; s++){
    var chs = [];
    for(c=0; c<this.nCh; c++){
      var a = new Float32Array(newLen);
      if(this.acc) a.set(this.acc[s][c].subarray(0, Math.min(this.acc[s][c].length, newLen)));
      var off = chunk.start - newStart;
      for(i=0; i<chunk.len; i++) a[off+i] += get(s, c, i) * fadeWeight(i, chunk.len, ov, chunk.first, chunk.last);
      chs.push(a);
    }
    acc.push(chs);
  }
  /* keepFrom 이전은 더 이상 겹치지 않음 → 확정. 필터 꼬리를 위해 짝수 경계로 */
  var finalizeEnd = keepFrom; if(!chunk.last) finalizeEnd -= this.tailPad;
  finalizeEnd = Math.max(this.written, finalizeEnd - (finalizeEnd & 1));
  this._flush(acc, newStart, finalizeEnd, chunk.last);
  /* 남길 부분: written 이전 32샘플(필터 문맥) 포함 */
  var keepStart = Math.max(newStart, this.written - 32);
  var cut = keepStart - newStart, rest = [];
  for(s=0; s<this.nStems; s++){ var r = []; for(c=0; c<this.nCh; c++) r.push(acc[s][c].slice(cut)); rest.push(r); }
  this.acc = rest; this.accStart = keepStart;
};
OverlapAdder.prototype._flush = function(acc, accStart, end, last){
  var from = this.written; if(end <= from) return;
  var d0 = from >> 1, d1 = last ? this.outLen : (end >> 1);
  for(var s=0; s<this.nStems; s++){
    for(var c=0; c<this.nCh; c++){
      var src = acc[s][c];
      /* 필터 문맥 포함해서 다운샘플 */
      var ctxStart = Math.max(0, from - 32 - accStart);
      var seg = src.subarray(ctxStart, src.length);
      var dsAll = halfband(seg, (seg.length + 1) >> 1);
      var base = (accStart + ctxStart) >> 1; /* accStart, ctxStart 모두 짝수일 때 정확 */
      var o = this.out[s][c];
      for(var k=d0; k<d1 && k<this.outLen; k++){
        var j = k - base;
        o[k] = (j >= 0 && j < dsAll.length) ? toI16(dsAll[j]) : 0;
      }
    }
  }
  this.written = last ? this.total : end;
};

export { STEM_NAMES, SEG, OVERLAP, planChunks, fadeWeight, halfband, OverlapAdder, toI16 };
