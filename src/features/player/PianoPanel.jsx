import React from 'react';
import { useState, useEffect, useRef, useMemo } from 'react';
import { stemMono, stemsMonoSum } from '../../lib/stems/mixer.js';
import { decodeMono } from '../../lib/trackAnalysis.js';
import { runPianoModel } from '../../lib/piano/pianoTranscribe.js';
import { postprocess, resampleTo16k, DEFAULT_TH } from '../../lib/piano/pianoPost.js';
import { buildPianoScore } from '../../lib/piano/pianoScore.js';
import { pianoScoreToMusicXml } from '../../lib/piano/musicxml.js';
import { pianoNotesToMidiBytes } from '../../lib/piano/pianoMidi.js';
import { idbSetPianoTranscription } from '../../lib/storage.js';
import { fmtTime } from '../../lib/timer.js';
import { decodeStereo44k, deviceWarning } from '../../lib/stems/separate.js';
import { runRoformerPiano, webgpuAvailable } from '../../lib/piano/roformer/roformer.js';
import { ROFORMER_MODEL } from '../../lib/piano/roformer/roformerModel.js';
const e = React.createElement;

/* ========================================================================
   플레이어 탭 — 피아노 채보(초안)
   ByteDance 피아노 채보 모델로 음표화 → 곡 박 격자에 맞춰 양손 큰보표 → MusicXML·MIDI 저장
   소리: 원곡 그대로(독주) / 분리한 피아노 파트 / 피아노+그 외+기타 합침(재즈 트리오용)
   props: track, analysis, stemRec, loop, getBuffer(id), seekTo(t), onSaved(tr)
   ======================================================================== */

var DEFAULTS = { onset: DEFAULT_TH.onset, minAmp: 0.1, split: 60 };
var NOTE_NAMES = ['도','도#','레','레#','미','파','파#','솔','솔#','라','라#','시'];
function noteName(m){ return NOTE_NAMES[m % 12] + (Math.floor(m/12) - 1); }
var SRC_LABEL = { mix: "원곡 그대로", trio: "피아노 쪽 소리만 (피아노+그 외+기타 파트)", piano: "피아노 파트만", roformer: "고음질 피아노 분리(BS-RoFormer)" };
var RF_KEY = 'gtr.pianoRoformerOn';
function testRoformerUrl(){ return typeof window !== 'undefined' ? window.__ROFORMER_MODEL_URL__ : undefined; }
function loadRfOn(){ try{ return localStorage.getItem(RF_KEY) === '1'; }catch(e){ return false; } }
function saveRfOn(v){ try{ localStorage.setItem(RF_KEY, v ? '1' : '0'); }catch(e){} }

function ScoreView(props){
  var ref = useRef(null);
  var wst = useState(0); var width = wst[0]; var setWidth = wst[1];
  useEffect(function(){
    function onR(){ if(ref.current) setWidth(ref.current.clientWidth); }
    onR(); window.addEventListener('resize', onR);
    return function(){ window.removeEventListener('resize', onR); };
  }, []);
  useEffect(function(){
    var alive = true;
    if(!ref.current || !width) return;
    import('../../lib/piano/pianoRender.js').then(function(mod){
      if(!alive || !ref.current) return;
      try{ mod.renderPianoScore(ref.current, props.score, { width: width, onMeasureClick: props.onMeasureClick }); }
      catch(err){ ref.current.textContent = "악보를 그리지 못했어요: " + (err && err.message || err); }
    });
    return function(){ alive = false; };
  }, [props.score, width]);
  return e("div",{ref:ref, className:"score-view piano-score"});
}

function PianoPanel(props){
  var track = props.track, rec = props.stemRec, an = props.analysis, loop = props.loop;
  var saved = track.pianoTranscription || null;
  var hasStems = !!(rec && rec.stems && rec.stems.piano);
  var rs = useState(null); var raw = rs[0]; var setRaw = rs[1];
  var nt = useState(saved ? saved.notes : null); var notes = nt[0]; var setNotes = nt[1];
  var pd = useState(saved ? (saved.pedals || []) : []); var pedals = pd[0]; var setPedals = pd[1];
  var pr = useState(saved ? Object.assign({}, DEFAULTS, saved.params) : DEFAULTS); var params = pr[0]; var setParams = pr[1];
  var rg = useState(saved ? saved.range : null); var range = rg[0]; var setRange = rg[1];
  var sv = useState(saved ? saved.source : null); var source = sv[0]; var setSource = sv[1];
  var sc = useState(hasStems ? 'trio' : 'mix'); var srcChoice = sc[0]; var setSrcChoice = sc[1];
  var rc = useState(loop ? 'loop' : 'all'); var rangeChoice = rc[0]; var setRangeChoice = rc[1];
  var bz = useState(null); var busy = bz[0]; var setBusy = bz[1];
  var er = useState(null); var err = er[0]; var setErr = er[1];
  var info = useState(null); var runInfo = info[0]; var setRunInfo = info[1];
  var handleRef = useRef(null);
  var rfs = useState(loadRfOn); var rfOn = rfs[0]; var setRfOn = rfs[1];
  var gpuOk = webgpuAvailable() || !!testRoformerUrl();

  useEffect(function(){
    var s = track.pianoTranscription || null;
    setRaw(null); setNotes(s ? s.notes : null); setPedals(s ? (s.pedals || []) : []);
    setParams(s ? Object.assign({}, DEFAULTS, s.params) : DEFAULTS); setRange(s ? s.range : null); setSource(s ? s.source : null);
    setErr(null); setRunInfo(null); if(handleRef.current){ handleRef.current.cancel(); handleRef.current = null; } setBusy(null);
  }, [track.id]);
  useEffect(function(){ if(hasStems && srcChoice === 'mix' && !notes) setSrcChoice('trio'); if(!hasStems && (srcChoice === 'trio' || srcChoice === 'piano')) setSrcChoice('mix'); }, [hasStems]);
  function toggleRf(v){ setRfOn(v); saveRfOn(v); if(v) setSrcChoice('roformer'); else if(srcChoice === 'roformer') setSrcChoice(hasStems ? 'trio' : 'mix'); }
  useEffect(function(){ if(loop && !notes) setRangeChoice('loop'); }, [!!loop]);
  useEffect(function(){ return function(){ if(handleRef.current) handleRef.current.cancel(); }; }, []);

  function persist(patch){
    var tr = Object.assign({ notes: notes, pedals: pedals, params: params, range: range, source: source, at: Date.now() }, patch);
    idbSetPianoTranscription(track.id, tr).catch(function(){});
    props.onSaved && props.onSaved(tr);
  }

  function toNotes(rawOut, onset, t0){
    var r = postprocess(rawOut, { onset: onset });
    r.notes.forEach(function(n){ n.start += t0; });
    r.pedals.forEach(function(p){ p.start += t0; p.end += t0; });
    return r;
  }

  function setParam(k, v){
    var np = Object.assign({}, params); np[k] = v; setParams(np);
    if(k === 'onset' && raw){
      var r = toNotes(raw, v, raw.t0);
      setNotes(r.notes); setPedals(r.pedals); persist({ notes: r.notes, pedals: r.pedals, params: np });
    }else persist({ params: np });
  }

  function run(){
    setErr(null); setRunInfo(null);
    var r = (rangeChoice === 'loop' && loop) ? { t0: loop.inT, t1: loop.outT } : { t0: 0, t1: null };
    var src = (srcChoice === 'roformer' && rfOn && gpuOk) ? 'roformer' : (hasStems && srcChoice !== 'roformer') ? srcChoice : 'mix';
    setBusy({ pct: 0, text: src === 'mix' || src === 'roformer' ? "곡 읽는 중…" : "파트 준비 중…" });
    var samplesP;
    if(src === 'roformer') samplesP = props.getBuffer(track.id).then(function(buf){ return decodeStereo44k(buf); }).then(function(dec){
      var a = Math.floor(r.t0*dec.sr), b = r.t1 ? Math.ceil(r.t1*dec.sr) : dec.left.length;
      if(b - a < dec.sr) throw new Error("범위가 너무 짧아요 (1초 이상)");
      var tu = testRoformerUrl();
      var h0 = runRoformerPiano(dec.left.slice(a, b), dec.right.slice(a, b), function(m){
        if(m.phase === 'download') setBusy({ pct: m.total ? m.done/m.total : 0, text: "고음질 분리 모델 내려받는 중 (처음 한 번, 약 " + Math.round(ROFORMER_MODEL.size/1e6) + "MB) " + Math.round(m.done/1e6) + "MB" });
        else if(m.phase === 'load') setBusy({ pct: 0, text: "고음질 분리 모델 여는 중…" });
        else if(m.phase === 'separate') setBusy({ pct: m.done/m.total, text: "피아노 소리 분리 중 " + Math.round(m.done/m.total*100) + "% (" + (m.backend === 'webgpu' ? "GPU" : "CPU") + ")" +
          (m.etaSec > 5 ? " · 남은 시간 약 " + Math.ceil(m.etaSec) + "초" : "") });
      }, { modelUrl: tu, allowWasm: !!tu });
      handleRef.current = h0;
      return h0.promise.then(function(m){ handleRef.current = null; return { samples: m.samples, sr: m.sr }; });
    }).catch(function(e3){
      if(String(e3 && e3.message) === 'GPU_REQUIRED') throw new Error("고음질 분리는 GPU를 쓸 수 있는 브라우저(PC의 크롬·엣지)에서만 돼요. 다른 소리 선택으로 해 보세요.");
      throw e3;
    });
    else if(src === 'piano') samplesP = Promise.resolve({ samples: stemMono(rec, 'piano', r.t0, r.t1), sr: rec.sr });
    else if(src === 'trio') samplesP = Promise.resolve({ samples: stemsMonoSum(rec, ['piano','other','guitar'], r.t0, r.t1), sr: rec.sr });
    else samplesP = props.getBuffer(track.id).then(function(buf){ return decodeMono(buf); }).then(function(dec){
      var a = Math.floor(r.t0*dec.sr), b = r.t1 ? Math.ceil(r.t1*dec.sr) : dec.samples.length;
      return { samples: dec.samples.slice(a, b), sr: dec.sr };
    });
    samplesP.then(function(x){
      if(x.samples.length < x.sr) throw new Error("범위가 너무 짧아요 (1초 이상)");
      var s16 = resampleTo16k(x.samples, x.sr);
      if(s16 === x.samples) s16 = s16.slice();
      var h = runPianoModel(s16, function(m){
        if(m.phase === 'download') setBusy({ pct: m.total ? m.done/m.total : 0, text: "피아노 채보 모델 내려받는 중 (처음 한 번, 약 154MB) " + Math.round(m.done/1e6) + "MB" });
        else if(m.phase === 'load') setBusy({ pct: 0, text: "모델 여는 중…" });
        else if(m.phase === 'run') setBusy({ pct: m.done/m.total, text: "음 찾는 중 " + Math.round(m.done/m.total*100) + "% (" + (m.backend === 'webgpu' ? "GPU" : "CPU") + ")" +
          (m.etaSec > 5 ? " · 남은 시간 약 " + Math.ceil(m.etaSec) + "초" : "") });
      }, { modelUrl: typeof window !== 'undefined' ? window.__PIANO_MODEL_URL__ : undefined });
      handleRef.current = h;
      return h.promise;
    }).then(function(m){
      handleRef.current = null;
      var rawOut = Object.assign({ frames: m.frames, t0: r.t0 }, m.raw);
      var res = toNotes(rawOut, params.onset, r.t0);
      var newRange = { t0: r.t0, t1: r.t1 || (an && an.duration) || null };
      setRaw(rawOut); setNotes(res.notes); setPedals(res.pedals); setRange(newRange); setSource(src); setBusy(null);
      setRunInfo({ backend: m.backend, seconds: m.seconds });
      persist({ notes: res.notes, pedals: res.pedals, range: newRange, source: src });
    }).catch(function(e2){
      handleRef.current = null; setBusy(null);
      if(String(e2 && e2.message).indexOf('cancel') < 0) setErr(String(e2 && e2.message || e2));
    });
  }
  function cancel(){ if(handleRef.current){ handleRef.current.cancel(); handleRef.current = null; } setBusy(null); }

  var filtered = useMemo(function(){ return notes ? notes.filter(function(n){ return n.amp >= params.minAmp; }) : null; }, [notes, params.minAmp]);
  var score = useMemo(function(){
    if(!filtered || !range) return null;
    return buildPianoScore(filtered, an, { t0: range.t0, t1: range.t1 || undefined, split: params.split, maxPoly: 5 });
  }, [filtered, range, an, params.split]);

  function download(data, name, type){
    var url = URL.createObjectURL(new Blob([data], { type: type }));
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); }, 1000);
  }
  function saveXml(){ download(pianoScoreToMusicXml(score, { title: track.name }), track.name + " (피아노 초안).musicxml", "application/vnd.recordare.musicxml+xml"); }
  function saveMidi(){ download(pianoNotesToMidiBytes(filtered, pedals, an, range, params.split), track.name + " (피아노 초안).mid", "audio/midi"); }

  var lbl = {style:{fontSize:"13px",fontWeight:"700"}};
  return e("div",{className:"card"},
    e("div",{className:"sec-label"},"🎹 피아노 채보 (초안)"),
    e("div",{className:"draft-banner"},
      e("b",null,"피아노 독주 녹음"), "에서는 꽤 정확해요 (이 모델은 연구 기준으로 독주 피아노 음을 약 97% 맞혀요). ",
      e("b",null,"밴드 녹음은 훨씬 덜 정확해요. "),
      "다른 악기 소리가 피아노 음으로 잡히거나 피아노 음이 빠져요. 재즈 트리오(피아노·베이스·드럼)는 위에서 파트 분리를 한 뒤 '피아노 쪽 소리만'으로 돌리면 베이스·드럼이 빠져서 나아져요. ",
      "혼·기타가 함께 연주하는 콤보는 그 소리가 피아노 음으로 섞여 나와요. 양손은 기준음으로 나누는 추정이에요. MusicXML로 저장해 MuseScore에서 다듬는 용도로 쓰세요."),
    e("div",{className:"bp-row"},
      e("span",lbl,"소리: "),
      e("button",{className:"speed-btn"+(srcChoice==='mix'?" on":""),onClick:function(){ setSrcChoice('mix'); }},"원곡 그대로 (피아노 독주)"),
      e("button",{className:"speed-btn"+(srcChoice==='trio'?" on":""),disabled:!hasStems,onClick:function(){ setSrcChoice('trio'); }},"피아노 쪽 소리만 (재즈 트리오)"),
      e("button",{className:"speed-btn"+(srcChoice==='piano'?" on":""),disabled:!hasStems,onClick:function(){ setSrcChoice('piano'); }},"피아노 파트만"),
      rfOn ? e("button",{className:"speed-btn"+(srcChoice==='roformer'?" on":""),disabled:!gpuOk,onClick:function(){ setSrcChoice('roformer'); }},"고음질 피아노 분리 (실험적)") : null
    ),
    e("div",{className:"rf-opt",style:{border:"1px dashed var(--line, #ccc)",borderRadius:"8px",padding:"8px 10px",margin:"6px 0",fontSize:"12px"}},
      e("label",{style:{fontWeight:"700",fontSize:"13px",display:"flex",gap:"6px",alignItems:"center"}},
        e("input",{type:"checkbox",className:"rf-toggle",checked:rfOn,disabled:!gpuOk && !rfOn,onChange:function(ev){ toggleRf(ev.target.checked); }}),
        "고음질 피아노 분리 쓰기 (BS-RoFormer, 실험적 · 기본은 꺼짐)"),
      e("div",{style:{color:"var(--sub)",marginTop:"4px",lineHeight:"1.5"}},
        "원곡에서 피아노 소리만 더 깨끗하게 떼어 낸 뒤 채보해요. 파트 분리를 미리 안 해도 돼요. 알아 둘 점:",
        e("br"), "· 처음 한 번 모델 파일 약 " + Math.round(ROFORMER_MODEL.size/1e6) + "MB를 내려받아요 (이후엔 저장된 걸 씀). 와이파이에서 쓰세요.",
        e("br"), "· GPU를 쓸 수 있는 브라우저(PC의 크롬·엣지)에서만 돼요. 휴대폰이나 GPU가 없는 브라우저에서는 꺼져 있어요.",
        e("br"), "· 이 모델 가중치는 처음 누가 어떤 데이터로 학습했는지, 어떤 라이선스인지 공개 기록이 없어요. 변환본(elicwhite, MIT)만 출처가 분명해요. 개인 연습용으로만 쓰는 걸 권해요.",
        e("br"), "· 분리에 시간이 더 걸리고(빠른 GPU에서도 곡 길이의 절반쯤) 메모리를 많이 써요.",
        !gpuOk ? e("div",{style:{color:"var(--warn, #b45309)",marginTop:"4px"}},"이 브라우저에서는 GPU(WebGPU)를 쓸 수 없어서 이 기능을 켤 수 없어요.") : null,
        (rfOn && deviceWarning()) ? e("div",{style:{color:"var(--warn, #b45309)",marginTop:"4px"}}, deviceWarning()) : null)
    ),
    srcChoice === 'roformer' ? null : !hasStems ? e("div",{style:{fontSize:"12px",color:"var(--sub)"}},"밴드 녹음이면 위 '파트 분리'를 먼저 하면 피아노 쪽 소리만 골라 채보할 수 있어요.") :
      e("div",{style:{fontSize:"12px",color:"var(--sub)"}},"분리 모델의 '피아노' 파트는 피아노 소리를 다 담지 못해서, 재즈 트리오는 피아노·그 외·기타 파트를 합친 '피아노 쪽 소리만'이 대개 나아요. 혼·기타가 있으면 '피아노 파트만'도 비교해 보세요."),
    e("div",{className:"bp-row"},
      e("span",lbl,"범위: "),
      e("button",{className:"speed-btn"+(rangeChoice==='loop'?" on":""),disabled:!loop,onClick:function(){ setRangeChoice('loop'); }},
        loop ? "구간반복 " + fmtTime(Math.floor(loop.inT)) + "~" + fmtTime(Math.floor(loop.outT)) : "구간반복 (먼저 IN/OUT 지정)"),
      e("button",{className:"speed-btn"+(rangeChoice==='all'?" on":""),onClick:function(){ setRangeChoice('all'); }},"곡 전체")
    ),
    busy ? e("div",null,
      e("div",{className:"stem-prog"}, e("div",{style:{width:Math.round((busy.pct||0)*100)+"%"}})),
      e("div",{className:"bp-row"}, e("span",{style:{fontSize:"13px"}}, busy.text),
        e("button",{className:"icon-btn",onClick:cancel},"취소"))
    ) : e("div",{className:"bp-row"},
      e("button",{className:"save-btn",onClick:run}, notes ? "↻ 다시 채보" : "🎹 피아노 채보"),
      e("span",{style:{fontSize:"12px",color:"var(--sub)"}}, srcChoice === 'roformer' && rfOn ?
        "처음 한 번 분리 모델(약 " + Math.round(ROFORMER_MODEL.size/1e6) + "MB)과 채보 모델(약 154MB)을 내려받아요. 와이파이에서 쓰세요." :
        "처음 한 번 모델(약 154MB)을 내려받아요. 와이파이에서 쓰세요."),
      !an ? e("span",{style:{fontSize:"12px",color:"var(--sub)"}},"박자 분석이 끝나면 마디가 곡과 맞아요") : null
    ),
    err ? e("div",{className:"stem-warn"},"채보하지 못했어요: " + err) : null,
    score ? e("div",null,
      e("div",{className:"bp-row"},
        e("label",{className:"bp-lbl"},"음 찾기 민감도",
          e("input",{type:"range",className:"slider",min:0.4,max:0.85,step:0.05,value:1-params.onset,disabled:!raw,
            onChange:function(ev){ setParam('onset', Math.round((1-parseFloat(ev.target.value))*100)/100); }})),
        e("label",{className:"bp-lbl"},"작은 소리 무시",
          e("input",{type:"range",className:"slider",min:0,max:0.6,step:0.05,value:params.minAmp,
            onChange:function(ev){ setParam('minAmp', parseFloat(ev.target.value)); }})),
        e("label",{className:"bp-lbl"},"양손 나누는 음: " + noteName(params.split),
          e("input",{type:"range",className:"slider",min:52,max:67,step:1,value:params.split,
            onChange:function(ev){ setParam('split', parseInt(ev.target.value, 10)); }}))
      ),
      !raw ? e("div",{style:{fontSize:"11px",color:"var(--sub)"}},"저장된 결과를 보여 주는 중이에요. 음 찾기 민감도를 바꾸려면 '다시 채보'를 누르세요.") : null,
      e("div",{style:{fontSize:"12px",color:"var(--sub)",margin:"4px 0"}},
        (SRC_LABEL[source] || "원곡") + "에서 뽑음 · " + score.measures.length + "마디 · 음 " + filtered.length + "개" +
        (pedals.length ? " · 페달 " + pedals.length + "번" : "") +
        (score.noBeatGrid ? " · 박자 분석이 없어 120BPM으로 가정" : "") +
        (runInfo ? " · " + (runInfo.backend === 'webgpu' ? "GPU" : "CPU") + " " + Math.round(runInfo.seconds) + "초" : "") +
        " · 마디 번호를 누르면 그 마디부터 재생"),
      e(ScoreView,{score:score, onMeasureClick:function(m){ props.seekTo(Math.max(0, m.startTime - 0.05)); }}),
      e("div",{className:"bp-row"},
        e("button",{className:"icon-btn",onClick:saveXml},"⬇ MusicXML 저장 (MuseScore용)"),
        e("button",{className:"icon-btn",onClick:saveMidi},"⬇ MIDI 저장")
      )
    ) : null
  );
}

export { PianoPanel };
