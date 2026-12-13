/* 테스트용 합성 오디오: 박 시각 목록 → 드럼/기타 같은 타격음 */
export function rng(seed){ var s = seed>>>0; return function(){ s = (s*1664525 + 1013904223)>>>0; return s/4294967296; }; }

/* hits: [{t, kind:'kick'|'snare'|'hat'|'pluck', amp}] */
export function render(hits, dur, sr, seed){
  var r = rng(seed||1);
  var n = Math.floor(dur*sr), out = new Float32Array(n);
  for(var i=0;i<n;i++) out[i] = (r()-0.5)*0.004; /* 노이즈 바닥 */
  hits.forEach(function(h){
    var st = Math.round(h.t*sr), amp = h.amp==null?1:h.amp;
    var len = Math.round(sr*(h.kind==='kick'?0.25:h.kind==='hat'?0.05:h.kind==='pluck'?0.6:0.15));
    for(var k=0;k<len && st+k<n;k++){
      if(st+k<0) continue;
      var tt = k/sr, v = 0;
      if(h.kind==='kick') v = Math.sin(2*Math.PI*(60+60*Math.exp(-tt*30))*tt)*Math.exp(-tt*12);
      else if(h.kind==='snare') v = ((r()-0.5)*1.6*Math.exp(-tt*25) + 0.4*Math.sin(2*Math.PI*190*tt)*Math.exp(-tt*20));
      else if(h.kind==='hat') v = (r()-0.5)*0.5*Math.exp(-tt*80);
      else v = (Math.sin(2*Math.PI*196*tt)+0.5*Math.sin(2*Math.PI*392*tt)+0.3*Math.sin(2*Math.PI*588*tt))*Math.exp(-tt*5)*0.5
             + (r()-0.5)*0.5*Math.exp(-tt*400); /* 피크가 줄을 긁는 짧은 잡음 */
      out[st+k] += v*amp*0.5;
    }
  });
  return out;
}

/* bpmAt(t) 곡선을 따라 박 시각 생성 */
export function beatTimes(dur, bpmAt, start){
  var t = start||0.5, out = [];
  while(t < dur-0.3){ out.push(t); t += 60/bpmAt(t); }
  return out;
}

/* 4/4 록 그루브: 1·3 킥, 2·4 스네어, 8분 하이햇 */
export function rockGroove(beats){
  var hits = [];
  beats.forEach(function(t,i){
    var b = i%4;
    hits.push({t:t, kind: (b===0||b===2)?'kick':'snare', amp: b===0?1.2:1});
    hits.push({t:t, kind:'hat', amp:0.6});
    var nx = beats[i+1] ? beats[i+1] : t + (t - (beats[i-1]||t-0.5));
    hits.push({t:(t+nx)/2, kind:'hat', amp:0.5});
  });
  return hits;
}
