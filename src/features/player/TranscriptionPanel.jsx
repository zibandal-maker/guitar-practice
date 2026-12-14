import React from 'react';
import { useState, useEffect, useRef, useMemo } from 'react';
import { stemMono } from '../../lib/stems/mixer.js';
import { decodeMono } from '../../lib/trackAnalysis.js';
import { runPitchModel } from '../../lib/transcribe/transcribe.js';
import { extractNotes } from '../../lib/transcribe/notes.js';
import { buildScore } from '../../lib/transcribe/score.js';
import { assignTab, nextStringFor, asciiTab } from '../../lib/transcribe/guitarTab.js';
import { notesToMidiBytes } from '../../lib/transcribe/midiExport.js';
import { idbSetTranscription } from '../../lib/storage.js';
import { fmtTime } from '../../lib/timer.js';
const e = React.createElement;

/* ========================================================================
   플레이어 탭 — 악보·타브 추출(초안)
   기타 파트(분리 결과)가 있으면 그걸, 없으면 원곡 전체를 Basic Pitch로 음표화 →
   곡 박 격자(박자 분석)에 맞춰 마디로 정리 → VexFlow 오선보 + 타브
   props: track, analysis, stemRec, loop({inT,outT}|null), getBuffer(id), seekTo(t), onSaved(tr)
   ======================================================================== */

var DEFAULTS = { onset: 0.5, frame: 0.3, minAmp: 0.15, mode: 'mono' };

function TabView(props){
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
    import('../../lib/transcribe/render.js').then(function(mod){
      if(!alive || !ref.current) return;
      try{
        mod.renderScore(ref.current, props.score, props.tab, {
          width: width, onTabNoteClick: props.onTabNoteClick, onMeasureClick: props.onMeasureClick });
      }catch(err){ ref.current.textContent = "악보를 그리지 못했어요: " + (err && err.message || err); }
    });
    return function(){ alive = false; };
  }, [props.score, props.tab, width]);
  return e("div",{ref:ref, className:"score-view"});
}

function TranscriptionPanel(props){
  var track = props.track, rec = props.stemRec, an = props.analysis, loop = props.loop;
  var saved = track.transcription || null;
  var rs = useState(null); var raw = rs[0]; var setRaw = rs[1];             /* 모델 원자료 (메모리) */
  var nt = useState(saved ? saved.notes : null); var notes = nt[0]; var setNotes = nt[1];
  var pr = useState(saved ? Object.assign({}, DEFAULTS, saved.params) : DEFAULTS); var params = pr[0]; var setParams = pr[1];
  var rg = useState(saved ? saved.range : null); var range = rg[0]; var setRange = rg[1];
  var src = useState(saved ? saved.source : null); var source = src[0]; var setSource = src[1];
  var ov = useState(saved && saved.overrides ? saved.overrides : {}); var overrides = ov[0]; var setOverrides = ov[1];
  var bz = useState(null); var busy = bz[0]; var setBusy = bz[1];          /* {pct, text, cancel} */
  var er = useState(null); var err = er[0]; var setErr = er[1];
  var rc = useState(loop ? 'loop' : 'all'); var rangeChoice = rc[0]; var setRangeChoice = rc[1];
  var cp = useState(false); var copied = cp[0]; var setCopied = cp[1];
  var handleRef = useRef(null);

  /* 곡이 바뀌면 상태 초기화 */
  useEffect(function(){
    var s = track.transcription || null;
    setRaw(null); setNotes(s ? s.notes : null); setParams(s ? Object.assign({}, DEFAULTS, s.params) : DEFAULTS);
    setRange(s ? s.range : null); setSource(s ? s.source : null); setOverrides(s && s.overrides ? s.overrides : {});
    setErr(null); if(handleRef.current){ handleRef.current.cancel(); handleRef.current = null; } setBusy(null);
  }, [track.id]);
  useEffect(function(){ if(loop && !notes) setRangeChoice('loop'); }, [!!loop]);
  useEffect(function(){ return function(){ if(handleRef.current) handleRef.current.cancel(); }; }, []);

  function persist(patch){
    var tr = Object.assign({ notes: notes, params: params, range: range, source: source, overrides: overrides, at: Date.now() }, patch);
    idbSetTranscription(track.id, tr).catch(function(){});
    props.onSaved && props.onSaved(tr);
  }

  function run(){
    setErr(null);
    var r = (rangeChoice === 'loop' && loop) ? { t0: loop.inT, t1: loop.outT } : { t0: 0, t1: null };
    var useStem = !!(rec && rec.stems && rec.stems.guitar);
    setBusy({ pct: 0, text: useStem ? "기타 파트 준비 중…" : "곡 읽는 중…" });
    var samplesP = useStem ? Promise.resolve(stemMono(rec, 'guitar', r.t0, r.t1)) :
      props.getBuffer(track.id).then(function(buf){ return decodeMono(buf); }).then(function(dec){
        /* decodeMono: 22.05kHz 모노 */
        var a = Math.floor(r.t0*dec.sr), b = r.t1 ? Math.ceil(r.t1*dec.sr) : dec.samples.length;
        return dec.samples.slice(a, b);
      });
    samplesP.then(function(samples){
      if(samples.length < 2205) throw new Error("범위가 너무 짧아요");
      var h = runPitchModel(samples, function(m){
        setBusy({ pct: m.pct, text: "음 찾는 중 " + Math.round(m.pct*100) + "% (" + (m.backend === 'webgl' ? "GPU" : "CPU") + ")" });
      });
      handleRef.current = h;
      return h.promise;
    }).then(function(m){
      handleRef.current = null;
      var rawOut = { n: m.n, nb: m.nb, frames: m.frames, onsets: m.onsets, offset: r.t0 };
      var ns = extractNotes(rawOut, { onset: params.onset, frame: params.frame, offset: r.t0 });
      var newRange = { t0: r.t0, t1: r.t1 || (an && an.duration) || null };
      var srcName = useStem ? 'guitar' : 'mix';
      setRaw(rawOut); setNotes(ns); setRange(newRange); setSource(srcName); setOverrides({}); setBusy(null);
      persist({ notes: ns, range: newRange, source: srcName, overrides: {} });
    }).catch(function(e2){
      handleRef.current = null; setBusy(null);
      if(String(e2 && e2.message).indexOf('cancel') < 0) setErr(String(e2 && e2.message || e2));
    });
  }
  function cancel(){ if(handleRef.current){ handleRef.current.cancel(); handleRef.current = null; } setBusy(null); }

  /* 민감도 변경: 모델 원자료가 있으면 즉시 다시 음표화 */
  function setParam(k, v){
    var np = Object.assign({}, params); np[k] = v; setParams(np);
    if((k === 'onset' || k === 'frame') && raw){
      var ns = extractNotes(raw, { onset: np.onset, frame: np.frame, offset: raw.offset });
      setNotes(ns); setOverrides({}); persist({ notes: ns, params: np, overrides: {} });
    }else persist({ params: np });
  }

  var score = useMemo(function(){
    if(!notes || !range) return null;
    var filtered = notes.filter(function(n){ return n.amp >= params.minAmp; });
    return buildScore(filtered, an, { t0: range.t0, t1: range.t1 || undefined, maxPoly: params.mode === 'mono' ? 1 : 4 });
  }, [notes, range, an, params.minAmp, params.mode]);
  var tab = useMemo(function(){ return score ? assignTab(score.events, overrides) : null; }, [score, overrides]);

  function onTabNoteClick(evId, midi){
    var cur = (tab[evId] || []).filter(function(n){ return n.midi === midi; })[0]; if(!cur) return;
    var used = (tab[evId] || []).filter(function(n){ return n.midi !== midi; }).map(function(n){ return n.string; });
    var ns = nextStringFor(midi, cur.string, used);
    if(ns === cur.string) return;
    var o = Object.assign({}, overrides); o[evId] = Object.assign({}, o[evId] || {}); o[evId][midi] = ns;
    setOverrides(o); persist({ overrides: o });
  }
  function resetTab(){ setOverrides({}); persist({ overrides: {} }); }

  function download(bytes, name, type){
    var url = URL.createObjectURL(new Blob([bytes], { type: type }));
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); }, 1000);
  }
  function saveMidi(){
    var filtered = notes.filter(function(n){ return n.amp >= params.minAmp; });
    download(notesToMidiBytes(filtered, an, range), track.name + " (기타 초안).mid", "audio/midi");
  }
  function copyTab(){
    var txt = track.name + " — 자동 추출 타브 초안\n\n" + asciiTab(score, tab);
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function(){
      setCopied(true); setTimeout(function(){ setCopied(false); }, 1500);
    }).catch(function(){ download(txt, track.name + " 타브.txt", "text/plain"); });
  }

  var hasStem = !!(rec && rec.stems && rec.stems.guitar);
  return e("div",{className:"card"},
    e("div",{className:"sec-label"},"🎼 악보 · 타브 뽑기 (초안)"),
    e("div",{className:"draft-banner"},
      e("b",null,"자동 추출 초안이에요. "),
      "멜로디·리프처럼 한 음씩 치는 부분은 꽤 맞지만, 코드 스트로크처럼 여러 음이 겹치면 음이 빠지거나 틀린 음이 섞여요. ",
      "타브의 줄·프렛 위치는 추정이라, 타브 숫자를 누르면 다른 줄로 바꿀 수 있어요. 박은 곡 박자 분석에 맞춰 정리해요."),
    e("div",{className:"bp-row"},
      e("span",{style:{fontSize:"13px",fontWeight:"700"}},"소리: "),
      e("span",{className:"pb-chip",style:hasStem?null:{background:"#fff4e5",color:"var(--orange)"}},
        hasStem ? "분리한 기타 파트" : "원곡 전체 (위에서 파트 분리를 먼저 하면 훨씬 정확해요)")
    ),
    e("div",{className:"bp-row"},
      e("span",{style:{fontSize:"13px",fontWeight:"700"}},"범위: "),
      e("button",{className:"speed-btn"+(rangeChoice==='loop'?" on":""),disabled:!loop,onClick:function(){ setRangeChoice('loop'); }},
        loop ? "구간반복 " + fmtTime(Math.floor(loop.inT)) + "~" + fmtTime(Math.floor(loop.outT)) : "구간반복 (먼저 IN/OUT 지정)"),
      e("button",{className:"speed-btn"+(rangeChoice==='all'?" on":""),onClick:function(){ setRangeChoice('all'); }},"곡 전체")
    ),
    e("div",{className:"bp-row"},
      e("span",{style:{fontSize:"13px",fontWeight:"700"}},"연주: "),
      e("button",{className:"speed-btn"+(params.mode==='mono'?" on":""),onClick:function(){ setParam('mode','mono'); }},"한 음씩 (멜로디·리프·솔로)"),
      e("button",{className:"speed-btn"+(params.mode==='poly'?" on":""),onClick:function(){ setParam('mode','poly'); }},"화음 포함 (코드)")
    ),
    busy ? e("div",null,
      e("div",{className:"stem-prog"}, e("div",{style:{width:Math.round((busy.pct||0)*100)+"%"}})),
      e("div",{className:"bp-row"}, e("span",{style:{fontSize:"13px"}}, busy.text),
        e("button",{className:"icon-btn",onClick:cancel},"취소"))
    ) : e("div",{className:"bp-row"},
      e("button",{className:"save-btn",onClick:run}, notes ? "↻ 다시 뽑기" : "🎼 악보 뽑기"),
      !an ? e("span",{style:{fontSize:"12px",color:"var(--sub)"}},"박자 분석이 끝나면 마디가 곡과 맞아요") : null
    ),
    err ? e("div",{className:"stem-warn"},"악보를 뽑지 못했어요: " + err) : null,
    score ? e("div",null,
      e("div",{className:"bp-row"},
        e("label",{className:"bp-lbl"},"음 찾기 민감도",
          e("input",{type:"range",className:"slider",min:0.3,max:0.7,step:0.05,value:1-params.onset,disabled:!raw,
            onChange:function(ev){ setParam('onset', Math.round((1-parseFloat(ev.target.value))*100)/100); }})),
        e("label",{className:"bp-lbl"},"작은 소리 무시",
          e("input",{type:"range",className:"slider",min:0,max:0.5,step:0.05,value:params.minAmp,
            onChange:function(ev){ setParam('minAmp', parseFloat(ev.target.value)); }}))
      ),
      !raw ? e("div",{style:{fontSize:"11px",color:"var(--sub)"}},"저장된 결과를 보여 주는 중이에요. 민감도를 바꾸려면 '다시 뽑기'를 누르세요.") : null,
      e("div",{style:{fontSize:"12px",color:"var(--sub)",margin:"4px 0"}},
        (source === 'mix' ? "원곡 전체에서 뽑음 · " : "기타 파트에서 뽑음 · ") + score.measures.length + "마디 · 음 " + score.events.length + "개" +
        (score.noBeatGrid ? " · 박자 분석이 없어 120BPM으로 가정" : "") + " · 마디 번호를 누르면 그 마디부터 재생"),
      e(TabView,{score:score, tab:tab, onTabNoteClick:onTabNoteClick,
        onMeasureClick:function(m){ props.seekTo(Math.max(0, m.startTime - 0.05)); }}),
      e("div",{className:"bp-row"},
        e("button",{className:"icon-btn",onClick:saveMidi},"⬇ MIDI 저장"),
        e("button",{className:"icon-btn",onClick:copyTab}, copied ? "복사했어요" : "📋 타브 텍스트 복사"),
        Object.keys(overrides).length ? e("button",{className:"icon-btn",onClick:resetTab},"줄 배치 처음대로") : null
      )
    ) : null
  );
}

export { TranscriptionPanel };
