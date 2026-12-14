/* 음표 → 표준 MIDI 파일 (DAW·Guitar Pro·MuseScore에서 열어 다듬기용). 연주 타이밍 그대로 + 분석 템포 */
import { Midi } from '@tonejs/midi';

function notesToMidiBytes(notes, an, range){
  var midi = new Midi();
  var t0 = range && range.t0 || 0;
  midi.header.setTempo(an && an.bpm ? an.bpm : 120);
  if(an && an.meter) midi.header.timeSignatures.push({ ticks: 0, timeSignature: [an.meter, 4] });
  midi.header.name = 'Guitar transcription draft';
  var tr = midi.addTrack();
  tr.name = 'Guitar'; tr.instrument.number = 25; /* Acoustic Guitar (steel) */
  notes.forEach(function(n){
    tr.addNote({ midi: n.midi, time: Math.max(0, n.start - t0), duration: Math.max(0.03, n.dur), velocity: Math.max(0.2, Math.min(1, n.amp*1.2)) });
  });
  return midi.toArray();
}

export { notesToMidiBytes };
