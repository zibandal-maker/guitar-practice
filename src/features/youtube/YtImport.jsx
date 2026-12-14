import React from 'react';
import { useState, useRef, useEffect } from 'react';
import { idbPut, idbGetMeta } from '../../lib/storage.js';
import { tabCaptureSupport, startTabCapture } from '../../lib/tabCapture.js';
import { fmtTime } from '../../lib/timer.js';
const e = React.createElement;

/* 유튜브 영상을 플레이어의 연습 도구(박자·파트 분리·기타 악보·피아노)로 가져오기.
   두 가지 길:
   1) 이 탭 소리 녹음 — 영상을 1배속으로 틀어 두는 동안 탭 소리를 실시간 녹음
   2) 내 음원 파일 연결 — 같은 곡 파일을 갖고 있으면 그걸 영상에 연결
   어느 쪽이든 유튜브 서버에서 파일을 내려받지 않고, 결과는 이 기기에만 저장된다. */
function YtImport(props){
  var video=props.video, playerRef=props.playerRef;
  var sup=tabCaptureSupport();
  var st=useState("idle"); var state=st[0]; var setState=st[1]; /* idle | rec | saving | done | err */
  var er=useState(""); var err=er[0]; var setErr=er[1];
  var el=useState(0); var elapsed=el[0]; var setElapsed=el[1];
  var dn=useState(null); var doneId=dn[0]; var setDoneId=dn[1];
  var recRef=useRef(null);
  var meta=useRef({ytStart:0, lastT:0, rate:1, vol:100, muted:false, stopping:false});

  useEffect(function(){ setState("idle"); setErr(""); setDoneId(null); },[video && video.id]);
  useEffect(function(){ return function(){ if(recRef.current){ recRef.current.cancel(); recRef.current=null; } }; },[]);

  /* 녹음 중 감시: 끝·일시정지·건너뛰기 */
  useEffect(function(){
    if(state!=="rec") return;
    var iv=setInterval(function(){
      var p=playerRef.current, r=recRef.current; if(!p||!r) return;
      var t=0, s=-1, d=0;
      try{ t=p.getCurrentTime()||0; s=p.getPlayerState(); d=p.getDuration()||0; }catch(x){ return; }
      var m=meta.current;
      if(s===0 || (d && t>=d-0.3)){ finish("끝까지 녹음했어요"); return; }
      if(s===1){ r.resume(); } else if(s===2){ r.pause(); }
      if(s===1 && (t<m.lastT-0.5 || t>m.lastT+2.5)){ finish("영상 위치를 옮겨서 거기까지만 저장했어요"); return; }
      if(s===1){ m.lastT=t; }
      setElapsed(Math.max(0,t-m.ytStart));
    },250);
    return function(){ clearInterval(iv); };
  },[state]);

  function begin(){
    var p=playerRef.current; if(!p) return;
    setErr("");
    startTabCapture().then(function(r){
      recRef.current=r;
      if(props.onBegin) props.onBegin();
      r.onEnded(function(){ finish("공유를 중지해서 거기까지만 저장했어요"); });
      var m=meta.current;
      try{ m.rate=p.getPlaybackRate(); m.vol=p.getVolume(); m.muted=p.isMuted(); }catch(x){}
      try{ p.setPlaybackRate(1); p.unMute(); p.setVolume(100); }catch(x){}
      var t0=0; try{ t0=p.getCurrentTime()||0; }catch(x){}
      if(props.dur && t0>props.dur-2) t0=0;
      try{ p.seekTo(t0,true); }catch(x){}
      m.ytStart=t0; m.lastT=t0; m.stopping=false;
      r.start();
      try{ p.playVideo(); }catch(x){}
      setElapsed(0); setState("rec");
    }).catch(function(x){
      if(x && (x.name==="NotAllowedError" || x.name==="AbortError")){ setErr("화면 공유를 취소했어요. 다시 누르고 '이 탭'과 '탭 오디오 공유'를 골라 주세요."); }
      else setErr((x && x.message) || "녹음을 시작하지 못했어요");
      setState("err");
    });
  }
  function finish(msg){
    var r=recRef.current, m=meta.current; if(!r || m.stopping) return;
    m.stopping=true; recRef.current=null;
    var p=playerRef.current;
    try{ p.pauseVideo(); p.setPlaybackRate(m.rate||1); p.setVolume(m.vol==null?100:m.vol); if(m.muted) p.mute(); }catch(x){}
    setState("saving");
    r.stop().then(function(blob){
      if(!blob || blob.size<2000){ throw new Error("녹음된 소리가 없어요. 탭 오디오 공유를 켰는지 확인해 주세요."); }
      return blob.arrayBuffer().then(function(buf){ return save(buf, blob.type||"audio/webm", m.ytStart, msg); });
    }).catch(function(x){ setErr((x&&x.message)||"저장하지 못했어요"); setState("err"); });
  }
  function save(buf, type, ytStart, msg){
    return idbGetMeta().then(function(metas){
      var order=metas.reduce(function(a,t){ return Math.max(a,(t.order||0)+1); },0);
      var title=(video.name||video.id);
      var id="trk_yt_"+Date.now();
      var rec={ id:id, name:"🎬 "+title+(ytStart>1?" ("+fmtTime(Math.floor(ytStart))+"~)":""), buffer:buf, type:type,
        order:order, source:"youtube", ytId:video.id, ytStart:ytStart };
      return idbPut(rec).then(function(){ setDoneId(id); setState("done"); setErr(msg||""); });
    });
  }
  function linkFile(file){
    if(!file) return;
    setErr(""); setState("saving");
    file.arrayBuffer().then(function(buf){ return save(buf, file.type||"audio/mpeg", 0, "파일을 연결했어요. 영상과 어긋나면 플레이어의 싱크 ± 로 맞춰 주세요."); })
      .catch(function(x){ setErr((x&&x.message)||"파일을 읽지 못했어요"); setState("err"); });
  }

  if(!video) return null;
  return e("div",{className:"card"},
    e("div",{className:"sec-label"},"🧰 이 영상으로 박자·파트 분리·악보 쓰기"),
    e("div",{className:"cap-note"},"영상 소리를 이 기기에 한 번 담아 두면, 플레이어 탭에서 영상과 함께 모든 연습 도구를 쓸 수 있어요."),

    state==="done" ? e("div",{className:"cap-box"},
      e("h4",null,"✅ 가져왔어요"),
      err ? e("div",{className:"cap-note"},err) : null,
      e("button",{className:"save-btn",style:{marginTop:"8px"},onClick:function(){ props.onOpen(doneId); }},"🎧 플레이어에서 연습 도구 열기")
    ) : null,

    state==="rec" ? e("div",{className:"cap-box"},
      e("div",{className:"cap-rec"},"녹음 중 "+fmtTime(Math.floor(elapsed))),
      e("div",{className:"cap-note",style:{marginTop:"6px"}},"영상이 끝나면 자동으로 저장돼요. 필요한 부분까지만 담으려면 아래를 누르세요. 녹음하는 동안 영상 위치를 옮기지 마세요."),
      e("button",{className:"play-btn playing",style:{marginTop:"8px"},onClick:function(){ finish(""); }},"■ 여기까지 저장")
    ) : null,

    state==="saving" ? e("div",{className:"cap-box"}, e("div",{className:"cap-note"},"저장하는 중…")) : null,

    (state==="idle"||state==="err") ? e("div",null,
      e("div",{className:"cap-box"},
        e("h4",null,"① 이 탭 소리 녹음"),
        e("div",{className:"cap-note"},
          "지금 영상 위치부터 1배속으로 재생하면서 들리는 소리를 그대로 녹음해요. 곡 길이만큼 시간이 걸려요. ",
          "브라우저 창에서 ", e("b",null,"'이 탭'"), "을 고르고 ", e("b",null,"'탭 오디오도 공유'"), "를 켜 주세요."),
        sup.ok ? e("button",{className:"play-btn",style:{marginTop:"8px"},onClick:begin},"⏺ 녹음 시작")
               : e("div",{className:"cap-warn"},sup.why),
        sup.warn ? e("div",{className:"cap-warn"},sup.warn) : null
      ),
      e("div",{className:"cap-box"},
        e("h4",null,"② 갖고 있는 음원 파일 연결"),
        e("div",{className:"cap-note"},"같은 곡 파일이 있으면 바로 연결돼요. 휴대폰에서도 돼요. 버전이 다르면 싱크가 맞지 않을 수 있어요."),
        e("label",{className:"icon-btn",style:{display:"inline-block",marginTop:"8px"}},"📁 파일 고르기",
          e("input",{type:"file",accept:"audio/*",style:{display:"none"},onChange:function(ev){ linkFile(ev.target.files[0]); ev.target.value=""; }}))
      ),
      err ? e("div",{className:"cap-warn"},err) : null,
      e("div",{className:"cap-note",style:{marginTop:"10px"}},
        "녹음과 파일은 이 기기 브라우저에만 저장되고 어디에도 올라가지 않아요. 개인 연습용으로만 쓰세요. ",
        "저작권이 있는 곡은 녹음한 파일을 공유하거나 배포하면 안 되고, 유튜브 약관이 영상 녹음을 막고 있으니 직접 판단해서 쓰세요.")
    ) : null
  );
}

export { YtImport };
