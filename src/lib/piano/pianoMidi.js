/* 피아노 음표 → MIDI (오른손·왼손 두 트랙, 세기 그대로, 서스테인 페달 CC64). 연주 타이밍 그대로 + 분석 템포 */
import { Midi } from '@tonejs/midi';
import { splitHands } from './pianoScore.js';

function pianoNotesToMidiBytes(notes, pedals, an, range, split){
  var midi = new Midi();
  var t0 = range && range.t0 || 0;
  midi.header.setTempo(an && an.bpm ? an.bpm : 120);
  if(an && an.meter) midi.header.timeSignatures.push({ ticks: 0, timeSignature: [an.meter, 4] });
  midi.header.name = 'Piano transcription draft';
  var h = splitHands(notes, split);
  [['Piano RH', h.rh], ['Piano LH', h.lh]].forEach(function(pair, i){
    var tr = midi.addTrack();
    tr.name = pair[0]; tr.channel = 0; tr.instrument.number = 0; /* Acoustic Grand Piano */
    pair[1].forEach(function(n){
      tr.addNote({ midi: n.midi, time: Math.max(0, n.start - t0), duration: Math.max(0.03, n.dur),
        velocity: Math.max(0.05, Math.min(1, n.vel != null ? n.vel/127 : n.amp)) });
    });
    if(i === 1 && pedals && pedals.length){
      pedals.forEach(function(p){
        if(p.end < t0) return;
        tr.addCC({ number: 64, value: 1, time: Math.max(0, p.start - t0) });
        tr.addCC({ number: 64, value: 0, time: Math.max(0, p.end - t0) });
      });
    }
  });
  return midi.toArray();
}

export { pianoNotesToMidiBytes };
