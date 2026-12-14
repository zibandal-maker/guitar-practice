import React from 'react';
import { NOTE_VALS } from '../lib/theory.js';
const e = React.createElement;

function MetronomeBar(props){
  var m = props.metro;
  function noteButtons(){
    return NOTE_VALS.map(function(n){
      return e("button",{
        key:n.id, className:"note-btn"+(m.noteVal===n.id?" on":""),
        onClick:function(){ m.setNoteVal(n.id); }
      }, n.label);
    });
  }
  function dots(){
    var arr=[]; for(var i=0;i<(m.meter||4);i++) arr.push(i);
    return e("div",{className:"dots"}, arr.map(function(i){
      return e("div",{key:i, className:"dot"+(i===0?" accent":"")+(m.playing&&m.beat===i?" act":"")});
    }));
  }
  function setBpm(v){ var x=Math.max(30,Math.min(260,v)); m.setBpm(x); }
  return e("div",{className:"card"},
    e("div",{className:"metro"},
      noteButtons(),
      e("div",{className:"divider"}),
      e("button",{className:"step-btn", onClick:function(){setBpm(m.bpm-5);}},"-5"),
      e("button",{className:"step-btn", onClick:function(){setBpm(m.bpm-1);}},"-1"),
      e("div",{className:"bpm-val"}, m.bpm),
      e("button",{className:"step-btn", onClick:function(){setBpm(m.bpm+1);}},"+1"),
      e("button",{className:"step-btn", onClick:function(){setBpm(m.bpm+5);}},"+5"),
      e("input",{type:"range", className:"slider", min:30, max:260, value:m.bpm,
        onChange:function(ev){ setBpm(parseInt(ev.target.value,10)); }}),
      m.tap ? e("button",{className:"step-btn", title:"박자에 맞춰 여러 번 누르면 BPM을 맞춥니다", onClick:m.tap},"탭") : null,
      m.setMeter ? e("select",{className:"meter-sel", value:m.meter, title:"박자표",
        onChange:function(ev){ m.setMeter(parseInt(ev.target.value,10)); }},
        [2,3,4,5,6,7].map(function(n){ return e("option",{key:n, value:n}, n+"/4"); })) : null,
      m.setVol ? e("input",{type:"range", className:"slider vol", min:0, max:1, step:0.05, value:m.vol, title:"클릭 음량",
        onChange:function(ev){ m.setVol(parseFloat(ev.target.value)); }}) : null,
      dots(),
      e("button",{className:"play-btn"+(m.playing?" playing":""), onClick:m.toggle},
        m.playing?"\u25A0 \uC815\uC9C0":"\u25B6 \uC7AC\uC0DD")
    )
  );
}

/* 점 라벨 결정: labelMode = fret/note/interval/degree */

export { MetronomeBar };
