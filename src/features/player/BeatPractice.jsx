import React from 'react';
import { useState, useRef, useEffect } from 'react';
import { useBeatPractice } from '../../hooks/useBeatPractice.js';
import { beatPosAt, barBeatOf, countSyllable, practiceGuide, summarizeHits } from '../../lib/beatAnalysis.js';
import { loadTimingHist, saveTimingHist } from '../../lib/storage.js';
const e = React.createElement;

/* ========================================================================
   플레이어 탭 — 곡 박자 분석 · 박자 클릭 · 속도 트레이너 · 마이크 타이밍 채점
   props: audioRef, track, analysis, status('run'|'err'|null), onReanalyze(opts),
          onUpdateAnalysis(patch), speed, setSpeed, playing, loopActive, loopWrapRef
   ======================================================================== */

var SUB_LABEL = { 1:"4분", 2:"8분", 3:"셋잇단", 4:"16분" };
var FEEL_LABEL = { 1:"4분음표 위주", 2:"8분음표 기반", 3:"셔플(스윙)", 4:"16분음표 기반" };
var CONF_LABEL = { high:"높음", mid:"보통", low:"낮음" };

function pct(x){ return Math.round(x*100); }

/* 현재 박 표시 (곡 재생 시각 기준, 화면 갱신은 박/분할이 바뀔 때만) */
function useLiveCount(audioRef, an, playing){
  var st = useState(null); var cnt = st[0]; var setCnt = st[1];
  var keyRef = useRef("");
  useEffect(function(){
    if(!an || !an.beats || an.beats.length < 2){ setCnt(null); return; }
    var raf = 0;
    function compute(){
      var el = audioRef.current;
      if(el){
        var pos = beatPosAt(an.beats, el.currentTime);
        var bi = Math.floor(pos), sub = an.swing ? 3 : (an.sub || 2);
        var si = Math.floor((pos - bi) * sub);
        var bb = barBeatOf(bi, an.downbeat || 0, an.meter || 4);
        var k = bi + ":" + si;
        if(k !== keyRef.current){
          keyRef.current = k;
          setCnt({ bar: bb.bar, beat: bb.beat, syl: countSyllable(bb.beat, si, sub), head: si === 0, pos: pos });
        }
      }
    }
    function loop(){ compute(); raf = requestAnimationFrame(loop); }
    keyRef.current = "";
    if(playing) raf = requestAnimationFrame(loop); else compute();
    return function(){ cancelAnimationFrame(raf); };
  }, [an, playing]);
  return cnt;
}

function HitMeter(props){
  var h = props.hit;
  var x = h ? Math.max(-100, Math.min(100, h.errMs)) : 0;
  var col = !h ? "#cfd6ea" : (Math.abs(h.errMs) <= 25 ? "var(--green)" : (Math.abs(h.errMs) <= 50 ? "var(--yellow)" : "var(--red)"));
  return e("div",{className:"hit-meter"},
    e("div",{className:"hm-zone"}),
    e("div",{className:"hm-center"}),
    h ? e("div",{className:"hm-dot", style:{left:(50 + x/2)+"%", background:col}}) : null,
    e("div",{className:"hm-lbl l"},"← 빠름"),
    e("div",{className:"hm-lbl r"},"늦음 →")
  );
}

function HitScatter(props){
  var hits = props.hits.slice(-64);
  var W = 640, H = 120, mid = H/2;
  function y(ms){ return mid + Math.max(-100, Math.min(100, ms)) / 100 * (mid - 6); }
  return e("svg",{viewBox:"0 0 "+W+" "+H, className:"hit-scatter", preserveAspectRatio:"none"},
    e("rect",{x:0, y:y(-25), width:W, height:y(25)-y(-25), fill:"rgba(16,185,129,.12)"}),
    e("line",{x1:0, x2:W, y1:mid, y2:mid, stroke:"#cfd6ea"}),
    e("text",{x:4, y:12, fontSize:10, fill:"#8a92b0"},"빠름 −100ms"),
    e("text",{x:4, y:H-4, fontSize:10, fill:"#8a92b0"},"늦음 +100ms"),
    hits.map(function(h, i){
      var a = Math.abs(h.errMs);
      var c = a <= 25 ? "#10b981" : (a <= 50 ? "#f59e0b" : "#ef4444");
      return e("circle",{key:i, cx: 20 + i*(W-30)/63, cy: y(h.errMs), r: h.beatInBar===1 && h.subIdx===0 ? 5 : 3.5, fill:c});
    })
  );
}

function BeatPractice(props){
  var an = props.analysis, track = props.track;
  var bp = useBeatPractice(props.audioRef, an);
  var live = useLiveCount(props.audioRef, an, props.playing);
  var guide = an ? practiceGuide(an) : null;

  var mu = useState(false); var songMuted = mu[0]; var setSongMuted = mu[1];
  var hi = useState(loadTimingHist()); var hist = hi[0]; var setHist = hi[1];
  var tr = useState({ on:false, start:70, end:100, step:5, every:4, unit:"bars", msg:"" });
  var trainer = tr[0]; var setTrainer = tr[1];
  var trCount = useRef(0);
  var speedRef = useRef(props.speed); speedRef.current = props.speed;
  var trRef = useRef(trainer); trRef.current = trainer;

  /* 곡 소리 끄기(클릭만): 곡은 무음으로 계속 흘러 박 격자를 이끈다 */
  useEffect(function(){ var el = props.audioRef.current; if(el) el.muted = songMuted; }, [songMuted, track && track.id]);
  useEffect(function(){ return function(){ var el = props.audioRef.current; if(el) el.muted = false; }; }, []);
  /* 곡이 바뀌면 이번 연습의 타격 기록과 트레이너는 초기화 */
  useEffect(function(){ bp.clearHits(); stopTrainer(""); }, [track && track.id]);

  /* ---------- 속도 트레이너 ---------- */
  function setPct(p){ props.setSpeed(Math.max(0.3, Math.min(1.5, Math.round(p)/100))); }
  function advance(){
    var t = trRef.current; if(!t.on) return;
    trCount.current++;
    if(trCount.current < t.every){ setTrainer(Object.assign({}, t, { msg: "" })); return; }
    trCount.current = 0;
    var cur = pct(speedRef.current);
    if(cur >= t.end){ stopTrainer("목표 속도 " + t.end + "%에 도달했습니다. 잘했어요!"); return; }
    var nx = Math.min(t.end, cur + t.step);
    setPct(nx);
    setTrainer(Object.assign({}, t, { msg: nx + "%로 올렸습니다." }));
  }
  function startTrainer(){
    if(trainer.unit === "loop" && !props.loopActive){
      setTrainer(Object.assign({}, trainer, { msg: "구간반복(IN/OUT)을 먼저 지정하거나, 단위를 '마디'로 바꿔 주세요." })); return;
    }
    trCount.current = 0;
    setPct(trainer.start);
    setTrainer(Object.assign({}, trainer, { on:true, msg: trainer.start + "%에서 시작합니다." }));
    bp.setKeepAlive(trainer.unit === "bars");
  }
  function stopTrainer(msg){
    setTrainer(function(t){ return Object.assign({}, t, { on:false, msg: msg || "" }); });
    bp.setKeepAlive(false);
  }
  useEffect(function(){
    if(!props.loopWrapRef) return;
    props.loopWrapRef.current = function(){ if(trRef.current.on && trRef.current.unit === "loop") advance(); };
    return function(){ props.loopWrapRef.current = null; };
  }, []);
  useEffect(function(){
    return bp.onBar(function(){ if(trRef.current.on && trRef.current.unit === "bars") advance(); });
  }, []);
  function trField(k, v){ var o = {}; o[k] = v; setTrainer(Object.assign({}, trainer, o)); }

  /* ---------- 기록 ---------- */
  function saveRecord(){
    var hs = bp.hits; if(hs.length < 8) return;
    /* 속도(배속)별로 나눠 저장 → 트레이너로 속도가 바뀌어도 단계별 기록이 남음 */
    var groups = {};
    hs.forEach(function(h){ var k = Math.round(h.rate*100); (groups[k] = groups[k] || []).push(h); });
    var add = [];
    Object.keys(groups).forEach(function(k){
      var s = summarizeHits(groups[k], an.meter || 4); if(!s || s.n < 4) return;
      add.push({ id: Date.now() + "_" + k, trackId: track.id, track: track.name, at: Date.now(),
        speedPct: +k, bpm: Math.round(an.bpm * k / 100), sub: groups[k][0].sub,
        n: s.n, meanMs: s.meanMs, sdMs: s.sdMs, pct25: s.pct25 });
    });
    var nh = hist.concat(add); setHist(nh); saveTimingHist(nh); bp.clearHits();
  }
  function delRecord(id){ var nh = hist.filter(function(r){ return r.id !== id; }); setHist(nh); saveTimingHist(nh); }

  /* ---------- 렌더: 분석 결과 ---------- */
  function analysisCard(){
    if(!track) return null;
    if(!an){
      return e("div",{className:"card"},
        e("div",{className:"sec-label"},"🥁 곡 박자 분석"),
        props.status === "run" ? e("div",{className:"placeholder"},"박자를 분석하는 중입니다… (곡 길이에 따라 몇 초)") :
        e("div",null,
          e("div",{className:"hint", style:{marginTop:0}},
            props.status === "err" ? "분석에 실패했습니다. 파일 형식이 브라우저에서 열리지 않을 수 있습니다." :
            "이 곡은 아직 박자 분석 전입니다. 새로 추가하는 곡은 자동으로 분석됩니다."),
          e("button",{className:"play-btn", style:{marginTop:"8px"}, onClick:function(){ props.onReanalyze({}); }},"🔍 박자 분석하기")
        )
      );
    }
    var eff = Math.round(an.bpm * props.speed);
    return e("div",{className:"card"},
      e("div",{style:{display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:"8px"}},
        e("div",{className:"sec-label", style:{marginBottom:0}},"🥁 곡 박자 분석"),
        props.status === "run" ? e("span",{className:"hint", style:{marginTop:0}},"다시 분석 중…") : null
      ),
      e("div",{className:"beat-stats"},
        e("div",{className:"bs-item"}, e("div",{className:"bs-v"}, an.bpm), e("div",{className:"bs-k"},"원곡 BPM")),
        e("div",{className:"bs-item"}, e("div",{className:"bs-v", style:{color:"var(--orange)"}}, eff), e("div",{className:"bs-k"},"지금 속도 "+pct(props.speed)+"%")),
        e("div",{className:"bs-item"}, e("div",{className:"bs-v"}, an.meter+"/4"), e("div",{className:"bs-k"},"박자")),
        e("div",{className:"bs-item"}, e("div",{className:"bs-v sm"}, FEEL_LABEL[an.swing?3:an.sub]||"-"), e("div",{className:"bs-k"},"리듬 느낌")),
        e("div",{className:"bs-item"}, e("div",{className:"bs-v sm"}, an.tempoSdPct > 3 ? an.tempoMin+"~"+an.tempoMax : "일정"), e("div",{className:"bs-k"},"템포 변화")),
        e("div",{className:"bs-item"}, e("div",{className:"bs-v sm"}, CONF_LABEL[an.confidence]||"-"), e("div",{className:"bs-k"},"분석 신뢰도"))
      ),
      guide ? e("div",{className:"tip-box", style:{marginTop:"10px"}},
        e("div",{className:"th"},"세는 법: ", e("span",{className:"count-pat"}, guide.count)),
        guide.tips.map(function(t, i){ return e("div",{key:i, className:"hint", style:{marginTop:"4px"}},"• "+t); }),
        e("button",{className:"mini-btn", style:{marginTop:"8px"}, onClick:function(){ setPct(guide.startPct); }},
          "추천 시작 속도 "+guide.startPct+"% ("+guide.startBpm+" BPM)로 맞추기")
      ) : null,
      e("div",{className:"beat-fix"},
        e("span",{className:"hint", style:{marginTop:0}},"클릭이 어긋나면:"),
        e("button",{className:"mini-btn", title:"박을 두 배로 잘게", onClick:function(){ props.onReanalyze({ bpmHint: an.bpm*2, meter: an.meter }); }},"BPM ×2"),
        e("button",{className:"mini-btn", title:"박을 절반으로", onClick:function(){ props.onReanalyze({ bpmHint: an.bpm/2, meter: an.meter }); }},"BPM ÷2"),
        e("button",{className:"mini-btn", title:"마디의 1박 위치를 한 박 뒤로", onClick:function(){ props.onUpdateAnalysis({ downbeat: ((an.downbeat||0)+1) % an.meter }); }},"1박 위치 →"),
        [3,4].map(function(m){
          return e("button",{key:m, className:"mini-btn"+(an.meter===m?" on":""), onClick:function(){ props.onUpdateAnalysis({ meter: m, downbeat: (an.downbeat||0) % m }); }}, m+"/4");
        }),
        e("button",{className:"mini-btn", onClick:function(){ props.onReanalyze({ meter: an.meter }); }},"다시 분석")
      )
    );
  }

  /* ---------- 렌더: 박 카운터 + 클릭 + 속도 ---------- */
  function practiceCard(){
    if(!an) return null;
    var meter = an.meter || 4, dots = [];
    for(var i=1; i<=meter; i++) dots.push(i);
    var clickSubs = an.swing ? [1,3] : [1,2,4];
    return e("div",{className:"card"},
      e("div",{className:"sec-label"},"🔔 곡 박자에 맞춘 메트로놈 · 속도 연습"),
      e("div",{className:"live-count"},
        e("div",{className:"lc-bar"}, live && live.bar > 0 ? live.bar+"마디" : (live ? "준비" : "-")),
        e("div",{className:"lc-dots"}, dots.map(function(d){
          return e("div",{key:d, className:"lc-dot"+(live && live.beat===d ? (d===1?" one":" act") : "")}, d);
        })),
        e("div",{className:"lc-syl"+(live && live.head ? " head" : "")}, live ? live.syl : "")
      ),
      e("div",{className:"bp-row"},
        e("button",{className:"play-btn"+(bp.clickOn?" playing":""), onClick:function(){ bp.ensureCtx(); bp.setClickOn(!bp.clickOn); }},
          bp.clickOn ? "🔔 클릭 끄기" : "🔔 곡 박자 클릭 켜기"),
        clickSubs.map(function(s){
          return e("button",{key:s, className:"mini-btn"+(bp.clickSub===s?" on":""), onClick:function(){ bp.setClickSub(s); }}, SUB_LABEL[s]);
        }),
        e("label",{className:"bp-lbl"},"클릭 음량",
          e("input",{type:"range", className:"slider", min:0, max:1, step:0.05, value:bp.clickVol,
            onChange:function(ev){ bp.setClickVol(parseFloat(ev.target.value)); }})),
        e("label",{className:"bp-chk"},
          e("input",{type:"checkbox", checked:songMuted, onChange:function(ev){ setSongMuted(ev.target.checked); }}),
          "곡 소리 끄기 (클릭만)")
      ),
      e("div",{className:"bp-row"},
        e("label",{className:"bp-lbl"},"싱크 보정 ", e("b",null,(bp.syncMs>0?"+":"")+bp.syncMs+"ms"),
          e("input",{type:"range", className:"slider", min:-150, max:150, step:5, value:bp.syncMs,
            onChange:function(ev){ bp.setSyncMs(parseInt(ev.target.value,10)); }})),
        e("span",{className:"hint", style:{marginTop:0}},"클릭이 곡보다 늦게 들리면 −, 빠르면 +")
      ),
      e("div",{className:"bp-row"},
        e("span",{style:{fontWeight:700}},"속도"),
        e("button",{className:"step-btn", onClick:function(){ setPct(pct(props.speed)-5); }},"−5%"),
        e("div",{className:"bpm-val", style:{minWidth:"70px"}}, pct(props.speed)+"%"),
        e("button",{className:"step-btn", onClick:function(){ setPct(pct(props.speed)+5); }},"+5%"),
        e("span",{className:"hint", style:{marginTop:0}}, "= "+Math.round(an.bpm*props.speed)+" BPM (음정 유지)")
      ),
      e("div",{className:"trainer"},
        e("div",{style:{fontWeight:700, marginBottom:"6px"}},"📈 속도 트레이너 — 느리게 시작해 자동으로 올리기"),
        e("div",{className:"bp-row"},
          numField("시작", trainer.start, "%", function(v){ trField("start", v); }),
          numField("목표", trainer.end, "%", function(v){ trField("end", v); }),
          numField("올림", trainer.step, "%", function(v){ trField("step", v); }),
          numField("매", trainer.every, "", function(v){ trField("every", Math.max(1, v)); }),
          e("select",{className:"tag-input", value:trainer.unit, onChange:function(ev){ trField("unit", ev.target.value); }},
            e("option",{value:"bars"},"마디마다"),
            e("option",{value:"loop"},"구간반복 회마다")),
          e("button",{className:"play-btn"+(trainer.on?" playing":""), onClick:function(){ if(trainer.on) stopTrainer("멈췄습니다."); else startTrainer(); }},
            trainer.on ? "■ 트레이너 정지" : "▶ 트레이너 시작")
        ),
        e("div",{className:"hint"},
          trainer.on ? ("지금 "+pct(props.speed)+"% · 다음 단계까지 "+Math.max(0, trainer.every - trCount.current)+(trainer.unit==="bars"?"마디":"회")+" 남음. ") : "",
          trainer.msg || (trainer.on ? "" : "재생을 시작하면 설정한 마디(또는 구간 반복) 수마다 속도가 올라갑니다."))
      )
    );
  }
  function numField(label, val, unit, onChange){
    return e("label",{className:"bp-num"}, label,
      e("input",{type:"number", value:val, onChange:function(ev){ var v = parseInt(ev.target.value,10); if(!isNaN(v)) onChange(v); }}), unit);
  }

  /* ---------- 렌더: 마이크 타이밍 채점 ---------- */
  function timingCard(){
    if(!an) return null;
    var hits = bp.hits, last = hits.length ? hits[hits.length-1] : null;
    var sum = summarizeHits(hits, an.meter || 4);
    var autoSub = an.swing ? 3 : (an.sub || 2);
    var myHist = hist.filter(function(r){ return r.trackId === track.id; }).slice(-8).reverse();
    return e("div",{className:"card"},
      e("div",{className:"sec-label"},"🎯 내 연주 타이밍 분석 (마이크)"),
      e("div",{className:"bp-row"},
        e("button",{className:"play-btn"+(bp.micOn?" playing":""), onClick:function(){ if(bp.micOn) bp.stopMic(); else bp.startMic(); }},
          bp.micOn ? "🎙 마이크 끄기" : "🎙 마이크 켜기"),
        e("div",{className:"mic-level"}, e("div",{style:{width: Math.min(100, Math.sqrt(bp.micLevel)*140)+"%"}})),
        e("label",{className:"bp-lbl"},"민감도 "+bp.sensitivity,
          e("input",{type:"range", className:"slider", min:1, max:10, step:1, value:bp.sensitivity,
            onChange:function(ev){ bp.setSensitivity(parseInt(ev.target.value,10)); }}))
      ),
      bp.micError ? e("div",{className:"hint", style:{color:"var(--red)"}}, bp.micError) : null,
      e("div",{className:"bp-row"},
        e("button",{className:"mini-btn", disabled:!bp.micOn || bp.calib.running, onClick:bp.calibrate},
          bp.calib.running ? "측정 중…" : "⏱ 지연 측정"),
        e("span",{className:"hint", style:{marginTop:0}},
          "입력 지연 ", e("b",null, bp.latencyMs==null ? "미측정" : bp.latencyMs+"ms")),
        e("button",{className:"mini-btn", onClick:function(){ bp.setLatencyMs((bp.latencyMs||0)-5); }},"−5"),
        e("button",{className:"mini-btn", onClick:function(){ bp.setLatencyMs((bp.latencyMs||0)+5); }},"+5")
      ),
      bp.calib.msg ? e("div",{className:"hint"}, bp.calib.msg) : null,
      bp.latencyMs==null ? e("div",{className:"hint"},"처음 한 번은 곡을 멈춘 상태에서 '지연 측정'을 눌러 주세요. 기기마다 마이크·스피커 지연이 달라서 보정해야 ms 단위 채점이 맞습니다.") : null,
      bp.bleed ? e("div",{className:"hint", style:{color:"var(--orange)"}},"스피커 소리가 마이크로 들어오고 있습니다. 이어폰을 쓰면 정확합니다. (클릭과 겹친 소리는 채점에서 빼지만, 곡 소리는 뺄 수 없습니다)") : null,
      e("div",{className:"bp-row"},
        e("span",{style:{fontWeight:700}},"채점 단위"),
        [0,1,2,4,3].map(function(s){
          return e("button",{key:s, className:"mini-btn"+(bp.gradeSub===s?" on":""), onClick:function(){ bp.setGradeSub(s); }},
            s===0 ? "자동("+SUB_LABEL[autoSub]+")" : SUB_LABEL[s]);
        })
      ),
      e(HitMeter,{hit:last}),
      e("div",{className:"hit-last"},
        last ? (Math.abs(last.errMs) <= 10 ? "정확! " : "") + (last.errMs===0 ? "0ms" : Math.abs(last.errMs)+"ms "+(last.errMs>0?"늦음":"빠름")) + " · "+(last.bar>0?last.bar+"마디 ":"")+last.beatInBar+"박" :
        (bp.micOn ? (props.playing ? "치면 여기에 결과가 나옵니다" : "곡을 재생하고 따라 치세요") : "마이크를 켜고 곡에 맞춰 치면 박마다 얼마나 빠르고 늦은지 보여줍니다")),
      sum ? e("div",null,
        e("div",{className:"beat-stats"},
          e("div",{className:"bs-item"}, e("div",{className:"bs-v"}, sum.n), e("div",{className:"bs-k"},"타격 수")),
          e("div",{className:"bs-item"}, e("div",{className:"bs-v", style:{color: Math.abs(sum.meanMs)>20?"var(--orange)":"var(--green)"}}, (sum.meanMs>0?"+":"")+sum.meanMs+"ms"), e("div",{className:"bs-k"},"평균 (＋늦음)")),
          e("div",{className:"bs-item"}, e("div",{className:"bs-v"}, "±"+sum.sdMs+"ms"), e("div",{className:"bs-k"},"흔들림(편차)")),
          e("div",{className:"bs-item"}, e("div",{className:"bs-v", style:{color: sum.pct25>=80?"var(--green)":"var(--text)"}}, sum.pct25+"%"), e("div",{className:"bs-k"},"±25ms 안"))
        ),
        e("div",{className:"hint"}, "박별 평균: ", sum.perBeat.map(function(v, i){
          return e("span",{key:i, className:"pb-chip"}, (i+1)+"박 "+(v==null?"-":(v>0?"+":"")+v+"ms"));
        })),
        e("div",{className:"tip-box", style:{marginTop:"8px"}}, e("div",{className:"th"},"💡 "+sum.advice)),
        e(HitScatter,{hits:hits}),
        e("div",{className:"bp-row"},
          e("button",{className:"save-btn", disabled:hits.length<8, onClick:saveRecord},"💾 이번 연습 기록 저장"),
          e("button",{className:"icon-btn", onClick:bp.clearHits},"초기화")
        )
      ) : null,
      myHist.length ? e("div",{style:{marginTop:"10px"}},
        e("div",{className:"sec-label"},"📋 이 곡 타이밍 기록"),
        myHist.map(function(r){
          var d = new Date(r.at);
          return e("div",{key:r.id, className:"saved-loop"},
            e("div",{style:{flex:1}},
              e("b",null, r.speedPct+"% ("+r.bpm+" BPM, "+(SUB_LABEL[r.sub]||"")+")"),
              e("div",{style:{fontSize:"11px", color:"#8a92b0"}},
                (d.getMonth()+1)+"/"+d.getDate()+" "+d.getHours()+":"+(d.getMinutes()<10?"0":"")+d.getMinutes()+
                " · "+r.n+"타 · 평균 "+(r.meanMs>0?"+":"")+r.meanMs+"ms · 편차 ±"+r.sdMs+"ms · ±25ms "+r.pct25+"%")),
            e("button",{className:"icon-btn", onClick:function(){ delRecord(r.id); }},"×"));
        })
      ) : null
    );
  }

  return e("div",null, analysisCard(), practiceCard(), timingCard());
}

/* 시크바 위 마디선 (분석 결과가 있을 때). 4마디마다 진하게 */
function BarTicks(props){
  var an = props.analysis, dur = props.dur;
  if(!an || !an.beats || !dur) return null;
  var meter = an.meter || 4, out = [];
  for(var i = an.downbeat || 0, k = 0; i < an.beats.length; i += meter, k++){
    out.push(e("div",{key:i, className:"bar-tick"+(k%4===0?" major":""), style:{left:(an.beats[i]/dur*100)+"%"}}));
  }
  return e("div",{className:"bar-ticks"}, out);
}

export { BeatPractice, BarTicks };
