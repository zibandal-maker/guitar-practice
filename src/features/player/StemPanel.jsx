import React from 'react';
import { useState, useEffect } from 'react';
import { subscribeJobs, getJob, runJob, clearJob, deviceWarning } from '../../lib/stems/separate.js';
import { cachedModelInfo, MODELS } from '../../lib/stems/modelCache.js';
import { idbDeleteStems } from '../../lib/storage.js';
import { STEM_LABEL, STEM_ICON, PRESETS, stemBytes } from '../../lib/stems/mixer.js';
const e = React.createElement;

/* ========================================================================
   플레이어 탭 — 파트 분리(htdemucs_6s, 브라우저 안에서 실행) + 파트 믹서
   props: track, stemRec(분리 결과|null), onStems(rec|null), getBuffer(id)→Promise<ArrayBuffer>,
          gains(현재 믹스|null=원곡), onGains(gains|null)
   ======================================================================== */

function mb(x){ return Math.round(x/1e6) + "MB"; }
function fmtEta(s){ if(s == null) return ""; if(s < 60) return "약 " + s + "초"; return "약 " + Math.round(s/60) + "분"; }

function useJob(id){
  var st = useState(0); var bump = st[1];
  useEffect(function(){ return subscribeJobs(function(){ bump(function(x){ return x+1; }); }); }, []);
  return getJob(id);
}

function progressText(job){
  var p = job.progress || {};
  var be = p.backend === 'webgpu' ? "GPU(WebGPU)" : (p.backend === 'wasm' ? "CPU" : "");
  if(job.phase === 'download') return "분리 모델 내려받는 중 (" + be + ") " + mb(p.done||0) + " / " + mb(p.total||0) + " · 처음 한 번만";
  if(job.phase === 'load') return "모델 준비 중 (" + be + ")…";
  if(job.phase === 'separate') return "파트 나누는 중 (" + be + ") " + p.done + " / " + p.total + " 구간" + (p.etaSec != null && p.done > 0 ? " · 남은 시간 " + fmtEta(p.etaSec) : "");
  if(job.phase === 'decoded') return "곡을 읽었어요. 분리 준비 중…";
  return "곡 읽는 중…";
}
function progressPct(job){
  var p = job.progress || {};
  if(job.phase === 'download') return p.total ? 0.3*p.done/p.total : 0;
  if(job.phase === 'load') return 0.32;
  if(job.phase === 'separate') return 0.35 + 0.65*(p.done/p.total);
  return 0.02;
}

function StemPanel(props){
  var track = props.track, rec = props.stemRec;
  var job = useJob(track.id);
  var pf = useState('auto'); var prefer = pf[0]; var setPrefer = pf[1];
  var mc = useState({}); var cached = mc[0]; var setCached = mc[1];
  var ack = useState(false); var warnAck = ack[0]; var setWarnAck = ack[1];
  var warn = deviceWarning();

  useEffect(function(){ cachedModelInfo().then(setCached); }, [job && job.state, !!rec]);

  function start(){
    runJob(track.id, props.getBuffer, { prefer: prefer }, function(r){ props.onStems(r, track.id); });
  }
  function del(){
    if(!confirm("이 곡의 분리 결과를 지울까요? 다시 쓰려면 분리를 새로 해야 해요.")) return;
    props.onGains(null);
    idbDeleteStems(track.id).then(function(){ props.onStems(null, track.id); });
  }

  var gains = props.gains;
  function setGain(name, v){
    var base = Object.assign({}, gains || PRESETS.orig.gains); base[name] = v;
    props.onGains(base);
  }
  function solo(name){
    var g = {}; rec.names.forEach(function(n){ g[n] = n === name ? 1 : 0; });
    props.onGains(g);
  }
  function presetOn(key){
    if(key === 'orig') return !gains;
    if(!gains) return false;
    var pg = PRESETS[key].gains;
    return rec.names.every(function(n){ return (gains[n] || 0) === pg[n]; });
  }

  var head = e("div",{className:"sec-label"},"🎚 파트 분리 — 기타만 듣기 · 기타 빼고 반주로 연습");

  /* 진행 중 */
  if(job && job.state === 'run'){
    return e("div",{className:"card"}, head,
      e("div",{className:"stem-prog"}, e("div",{style:{width:Math.round(progressPct(job)*100)+"%"}})),
      e("div",{style:{fontSize:"13px",margin:"6px 0"}}, progressText(job)),
      e("div",{style:{fontSize:"12px",color:"var(--sub)"}},"분리하는 동안 다른 곡을 듣거나 다른 탭을 써도 돼요. 브라우저 탭을 닫으면 멈춰요."),
      e("button",{className:"icon-btn",style:{marginTop:"8px"},onClick:function(){ job.cancel(); }},"취소")
    );
  }
  /* 실패 */
  if(job && job.state === 'err'){
    return e("div",{className:"card"}, head,
      e("div",{className:"stem-warn"}, "분리하지 못했어요: " + job.error),
      job.log && job.log.length ? e("div",{style:{fontSize:"11px",color:"var(--sub)",margin:"4px 0"}}, job.log.join(" · ")) : null,
      e("div",{style:{fontSize:"12px",color:"var(--sub)",margin:"6px 0"}},"메모리 부족이면 PC에서, GPU 문제면 아래 'CPU로만'을 골라 다시 해 보세요."),
      e("div",{className:"bp-row"},
        e("select",{className:"memo-in",style:{maxWidth:"200px"},value:prefer,onChange:function(ev){ setPrefer(ev.target.value); }},
          e("option",{value:"auto"},"자동 (GPU 우선)"), e("option",{value:"wasm"},"CPU로만")),
        e("button",{className:"save-btn",onClick:function(){ clearJob(track.id); start(); }},"다시 시도")
      )
    );
  }
  /* 아직 분리 전 */
  if(!rec){
    var anyCached = cached.webgpu || cached.wasm;
    return e("div",{className:"card"}, head,
      e("div",{style:{fontSize:"13px",lineHeight:"1.6"}},
        "곡을 드럼 · 베이스 · 기타 · 피아노 · 보컬 · 그 외 악기, 6개 파트로 나눠요. 인터넷 서버로 곡을 보내지 않고 이 브라우저 안에서 처리해요."),
      e("ul",{className:"stem-notes"},
        e("li",null, anyCached ? "분리 모델이 이미 저장돼 있어요." :
          "처음 한 번 분리 모델을 내려받아요 (GPU용 약 " + mb(MODELS.webgpu.size) + ", CPU용 약 " + mb(MODELS.wasm.size) + "). 이후엔 저장된 걸 씁니다."),
        e("li",null,"곡 길이와 기기에 따라 몇 분에서 십몇 분 걸려요. GPU(WebGPU)를 쓸 수 있는 PC가 훨씬 빨라요. 진행 중엔 남은 시간을 보여 줘요."),
        e("li",null,"결과는 이 곡에 저장돼서 다음엔 바로 써요 (4분 곡 약 130MB).")
      ),
      warn ? e("div",{className:"stem-warn"}, warn,
        e("label",{className:"bp-chk",style:{marginTop:"6px"}},
          e("input",{type:"checkbox",checked:warnAck,onChange:function(ev){ setWarnAck(ev.target.checked); }}), "그래도 이 기기에서 해 볼게요")) : null,
      e("div",{className:"bp-row"},
        e("select",{className:"memo-in",style:{maxWidth:"200px"},value:prefer,onChange:function(ev){ setPrefer(ev.target.value); }},
          e("option",{value:"auto"},"자동 (GPU 우선)"), e("option",{value:"wasm"},"CPU로만")),
        e("button",{className:"save-btn",disabled:!!warn && !warnAck,onClick:start},"✂ 이 곡 파트 분리하기")
      )
    );
  }

  /* 분리 결과 + 믹서 */
  return e("div",{className:"card"}, head,
    e("div",{className:"bp-row"},
      Object.keys(PRESETS).map(function(k){
        return e("button",{key:k,className:"speed-btn"+(presetOn(k)?" on":""),
          onClick:function(){ props.onGains(k === 'orig' ? null : Object.assign({}, PRESETS[k].gains)); }}, PRESETS[k].label);
      })
    ),
    e("div",{className:"stem-mixer"},
      rec.names.map(function(n){
        var g = gains ? (gains[n] || 0) : 1;
        return e("div",{key:n,className:"stem-row"+(g===0?" muted":"")},
          e("div",{className:"stem-name"}, STEM_ICON[n] + " " + STEM_LABEL[n] + (n === "piano" ? " (실험적)" : "")),
          e("button",{className:"stem-mute"+(g===0?" on":""),title:"끄기/켜기",onClick:function(){ setGain(n, g===0?1:0); }}, g===0?"꺼짐":"켜짐"),
          e("button",{className:"stem-solo",title:"이 파트만",onClick:function(){ solo(n); }},"이것만"),
          e("input",{type:"range",className:"slider",min:0,max:1.5,step:0.05,value:g,
            onChange:function(ev){ setGain(n, parseFloat(ev.target.value)); }}),
          e("span",{className:"stem-pct"}, Math.round(g*100)+"%")
        );
      })
    ),
    e("div",{style:{fontSize:"12px",color:"var(--sub)",marginTop:"8px",lineHeight:"1.6"}},
      gains ? "지금 파트 믹스로 재생 중이에요 (배속·구간반복·박자 클릭 그대로 동작). '원곡'을 누르면 원래 파일로 돌아가요." :
              "지금 원곡 파일로 재생 중이에요. 위에서 '기타만'이나 '기타 빼고'를 눌러 보세요.",
      e("br"),
      "기타 파트는 보컬·드럼보다 덜 깔끔하게 나뉠 수 있어요(다른 악기 소리가 조금 섞임). 피아노 파트는 분리 모델 자체가 아직 약해서(모델 제작진도 실험적이라고 밝힘) 다른 악기가 많이 섞이거나 피아노 소리가 '그 외' 파트로 빠질 수 있어요. 분리 결과는 22kHz로 저장돼 원곡보다 고음이 살짝 덜 밝아요."
    ),
    e("div",{className:"bp-row",style:{justifyContent:"space-between"}},
      e("span",{style:{fontSize:"11px",color:"var(--sub)"}},
        (rec.backend === 'webgpu' ? "GPU" : "CPU") + "로 분리 · " + (rec.seconds != null ? rec.seconds + "초 걸림 · " : "") + "저장 용량 약 " + mb(stemBytes(rec))),
      e("button",{className:"icon-btn",onClick:del},"분리 결과 지우기")
    )
  );
}

export { StemPanel };
