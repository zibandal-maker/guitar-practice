/* ========================================================================
   마이크 타격(온셋) 검출기 — 기타 피킹/스트로크의 어택 시각을 샘플 단위로 잡는다.
   createOnsetDetector는 바깥 변수를 참조하지 않는 자기완결 함수라서
   toString()으로 AudioWorklet 소스에 그대로 넣어 오디오 스레드에서 돌린다.
   (빌드 결과에서도 동작하도록 별도 파일 대신 Blob URL로 워클릿 등록)
   ======================================================================== */

function createOnsetDetector(sr, opts){
  opts = opts || {};
  var thr = opts.threshold || 0.02;          /* 절대 문턱(빠른 엔벨로프) */
  var ratio = opts.ratio || 1.8;             /* 느린 엔벨로프 대비 상승 배수 */
  var refr = Math.round(sr * (opts.refractoryMs || 70) / 1000); /* 연속 검출 금지 구간 */
  var rel = Math.exp(-1 / (sr * 0.005));     /* 빠른 엔벨로프 릴리즈 5ms */
  var cs = 1 - Math.exp(-1 / (sr * 0.12));   /* 느린 엔벨로프 120ms */
  var meterEvery = Math.round(sr * 0.1);
  var px = 0, fast = 0, slow = 0, hold = 0, peak = 0, mcount = 0;
  function process(buf, startFrame){
    var out = null;
    for(var i = 0; i < buf.length; i++){
      var x = buf[i];
      var y = x - 0.97 * px; px = x;           /* 프리엠퍼시스: 어택 강조, 웅웅거림 억제 */
      var ay = y < 0 ? -y : y;
      fast = ay > fast ? ay : fast * rel;
      if(hold > 0) hold--;
      else if(fast > thr && fast > ratio * slow){
        if(!out) out = [];
        out.push({ frame: startFrame + i, level: fast });
        hold = refr;
      }
      slow += (fast - slow) * cs;
      var ax = x < 0 ? -x : x; if(ax > peak) peak = ax;
      if(++mcount >= meterEvery){
        if(!out) out = [];
        out.push({ meter: peak });
        peak = 0; mcount = 0;
      }
    }
    return out;
  }
  return {
    process: process,
    setThreshold: function(t){ if(t > 0) thr = t; }
  };
}

/* 민감도(1~10) → 문턱값. 10이 가장 민감 */
function sensitivityToThreshold(s){
  s = Math.max(1, Math.min(10, s || 5));
  return 0.15 * Math.pow(0.685, s - 1);   /* 1 → 0.15, 5 → 0.033, 10 → 0.005 */
}

var workletUrl = null;
function onsetWorkletURL(){
  if(workletUrl) return workletUrl;
  var src =
    "var createOnsetDetector = " + createOnsetDetector.toString() + ";\n" +
    "class GpOnsetProcessor extends AudioWorkletProcessor {\n" +
    "  constructor(options){ super(); var o = (options && options.processorOptions) || {};\n" +
    "    this.det = createOnsetDetector(sampleRate, o); var self = this;\n" +
    "    this.port.onmessage = function(ev){ if(ev.data && ev.data.threshold) self.det.setThreshold(ev.data.threshold); }; }\n" +
    "  process(inputs){ var ch = inputs[0] && inputs[0][0];\n" +
    "    if(ch){ var ev = this.det.process(ch, currentFrame); if(ev) for(var i=0;i<ev.length;i++) this.port.postMessage(ev[i]); }\n" +
    "    return true; }\n" +
    "}\n" +
    "registerProcessor('gp-onset', GpOnsetProcessor);\n";
  workletUrl = URL.createObjectURL(new Blob([src], { type: "application/javascript" }));
  return workletUrl;
}

export { createOnsetDetector, sensitivityToThreshold, onsetWorkletURL };
