/* 분리된 파트(Int16 스테레오)를 원하는 음량으로 섞어 WAV Blob으로 만든다.
   기존 플레이어(<audio>)에 그대로 넣으므로 배속(음정 유지)·구간반복·박자 클릭이 모두 그대로 동작한다. */

/* gains: { name: 0..1.5 }. 반환: Int16Array 인터리브 스테레오 */
function mixStems(rec, gains){
  var n = rec.length, out = new Int16Array(n*2);
  var acc = new Float32Array(n*2);
  var any = false;
  rec.names.forEach(function(name){
    var g = gains[name]; if(!(g > 0)) return;
    var st = rec.stems[name]; if(!st) return;
    any = true;
    var L = st[0], R = st[1];
    for(var i=0; i<n; i++){ acc[2*i] += L[i]*g; acc[2*i+1] += R[i]*g; }
  });
  if(!any) return out;
  for(var i=0; i<2*n; i++){
    var v = acc[i];
    out[i] = v > 32767 ? 32767 : (v < -32768 ? -32768 : Math.round(v));
  }
  return out;
}

function wavFromInt16(interleaved, sr, ch){
  var dataLen = interleaved.length*2, buf = new ArrayBuffer(44 + dataLen), dv = new DataView(buf);
  function str(o, s){ for(var i=0; i<s.length; i++) dv.setUint8(o+i, s.charCodeAt(i)); }
  str(0,'RIFF'); dv.setUint32(4, 36+dataLen, true); str(8,'WAVE');
  str(12,'fmt '); dv.setUint32(16,16,true); dv.setUint16(20,1,true); dv.setUint16(22,ch,true);
  dv.setUint32(24,sr,true); dv.setUint32(28,sr*ch*2,true); dv.setUint16(32,ch*2,true); dv.setUint16(34,16,true);
  str(36,'data'); dv.setUint32(40,dataLen,true);
  new Int16Array(buf, 44).set(interleaved);
  return buf;
}

function mixToWavBlob(rec, gains){
  return new Blob([wavFromInt16(mixStems(rec, gains), rec.sr, 2)], { type: 'audio/wav' });
}

/* 한 파트를 모노 Float32로 (악보 추출 입력: 22.05kHz 모노) */
function stemMono(rec, name, t0, t1){
  var st = rec.stems[name], sr = rec.sr;
  var a = Math.max(0, Math.floor((t0||0)*sr)), b = Math.min(rec.length, t1 ? Math.ceil(t1*sr) : rec.length);
  var out = new Float32Array(Math.max(0, b-a));
  for(var i=a; i<b; i++) out[i-a] = (st[0][i] + st[1][i]) / 65536;
  return out;
}

/* 여러 파트를 더한 모노 (재즈 트리오: 피아노 소리가 piano·other·guitar로 흩어지는 경우가 많아 합쳐서 쓴다) */
function stemsMonoSum(rec, names, t0, t1){
  var out = null;
  names.forEach(function(name){
    if(!rec.stems[name]) return;
    var m = stemMono(rec, name, t0, t1);
    if(!out) out = m; else for(var i=0; i<out.length; i++) out[i] += m[i];
  });
  return out || new Float32Array(0);
}

function stemBytes(rec){ return rec ? rec.length*2*2*rec.names.length : 0; }

var STEM_LABEL = { drums:"드럼", bass:"베이스", other:"기타 악기(그 외)", vocals:"보컬", guitar:"기타", piano:"피아노" };
var STEM_ICON = { drums:"🥁", bass:"🎸", other:"🎛", vocals:"🎤", guitar:"🎸", piano:"🎹" };

var PRESETS = {
  orig:     { label:"원곡(파트 합침)", gains:{ drums:1, bass:1, other:1, vocals:1, guitar:1, piano:1 } },
  guitarOnly:{ label:"기타만",        gains:{ drums:0, bass:0, other:0, vocals:0, guitar:1, piano:0 } },
  noGuitar: { label:"기타 빼고(반주)", gains:{ drums:1, bass:1, other:1, vocals:1, guitar:0, piano:1 } },
  noVocal:  { label:"보컬 빼고",      gains:{ drums:1, bass:1, other:1, vocals:0, guitar:1, piano:1 } },
  pianoTrio:{ label:"피아노 쪽만(재즈 트리오용)", gains:{ drums:0, bass:0, other:1, vocals:0, guitar:1, piano:1 } },
  rhythm:   { label:"드럼+베이스",    gains:{ drums:1, bass:1, other:0, vocals:0, guitar:0, piano:0 } }
};

export { mixStems, wavFromInt16, mixToWavBlob, stemMono, stemsMonoSum, stemBytes, STEM_LABEL, STEM_ICON, PRESETS };
