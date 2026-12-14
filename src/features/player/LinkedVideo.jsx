import React from 'react';
import { useState, useRef, useEffect } from 'react';
import { loadYT } from '../../lib/youtube.js';
import { videoTimeFor } from '../../lib/tabCapture.js';
const e = React.createElement;

/* 유튜브와 연결된 곡: 소리는 내 기기에 저장된 녹음(또는 내 파일)이 재생하고,
   유튜브 영상은 소리를 끈 채 그 시간에 맞춰 따라간다.
   그래서 파트 분리 믹스·배속·구간반복·박자 클릭이 영상과 같이 움직인다. */
function LinkedVideo(props){
  var ytId=props.ytId, ytStart=props.ytStart||0, offset=props.offset||0;
  var audioRef=props.audioRef;
  var wrapRef=useRef(null);
  var playerRef=useRef(null);
  var rd=useState(false); var ready=rd[0]; var setReady=rd[1];
  var offRef=useRef(offset); offRef.current=offset;

  useEffect(function(){
    var mount=document.createElement("div");
    if(wrapRef.current) wrapRef.current.appendChild(mount);
    var dead=false;
    setReady(false);
    loadYT().then(function(YT){
      if(dead) return;
      playerRef.current=new YT.Player(mount,{
        height:"100%", width:"100%", videoId:ytId,
        playerVars:{ rel:0, modestbranding:1, playsinline:1, controls:0, disablekb:1, fs:0, iv_load_policy:3 },
        events:{ onReady:function(ev){ try{ ev.target.mute(); }catch(x){} if(!dead) setReady(true); } }
      });
    });
    return function(){ dead=true; try{ playerRef.current && playerRef.current.destroy && playerRef.current.destroy(); }catch(x){} playerRef.current=null; };
  },[ytId]);

  /* 오디오가 주인: 재생/정지·배속·위치를 영상이 따라간다 */
  useEffect(function(){
    if(!ready) return;
    var iv=setInterval(function(){
      var p=playerRef.current, a=audioRef.current; if(!p||!a||!p.getPlayerState) return;
      try{
        var target=videoTimeFor(a.currentTime, ytStart, offRef.current);
        var st=p.getPlayerState(); /* 1=재생, 2=정지, 3=버퍼링, 5=대기 */
        if(p.isMuted && !p.isMuted()) p.mute();
        var rate=a.playbackRate||1;
        if(Math.abs((p.getPlaybackRate&&p.getPlaybackRate())-rate)>0.01) p.setPlaybackRate(rate);
        if(a.paused){
          if(st===1||st===3) p.pauseVideo();
          if(Math.abs(p.getCurrentTime()-target)>0.15) p.seekTo(Math.max(0,target),true);
        } else {
          if(st!==1 && st!==3) p.playVideo();
          var drift=p.getCurrentTime()-target;
          if(Math.abs(drift)>0.3) p.seekTo(Math.max(0,target),true);
        }
      }catch(x){}
    },250);
    return function(){ clearInterval(iv); };
  },[ready, ytStart]);

  return e("div",{className:"linked-video"},
    e("div",{className:"yt-frame"}, e("div",{ref:wrapRef, style:{position:"absolute",inset:0}})),
    e("div",{className:"lv-row"},
      e("span",{className:"lv-note"},"🎬 영상은 소리 없이 따라가요 · 소리는 내 기기의 녹음"),
      e("span",{className:"lv-sync"},
        "싱크 ",
        e("button",{className:"step-btn sm",onClick:function(){ props.onOffset(Math.round((offset-0.05)*100)/100); }},"−"),
        e("b",null,(offset>0?"+":"")+offset.toFixed(2)+"s"),
        e("button",{className:"step-btn sm",onClick:function(){ props.onOffset(Math.round((offset+0.05)*100)/100); }},"+")
      )
    )
  );
}

export { LinkedVideo };
