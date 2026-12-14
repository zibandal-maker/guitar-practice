/* 피아노 악보(buildPianoScore 결과) → MusicXML 3.1 (MuseScore·Sibelius·Finale에서 열어 다듬기용).
   한 파트, 두 오선(1: 오른손 높은음자리표, 2: 왼손 낮은음자리표). 음 길이는 박 격자 칸 단위. */
import { splitDuration } from '../transcribe/score.js';

var STEPS = [['C',0],['C',1],['D',0],['D',1],['E',0],['F',0],['F',1],['G',0],['G',1],['A',0],['A',1],['B',0]];
var TYPE = { w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th' };

function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

function pitchXml(midi){
  var st = STEPS[midi % 12], oct = Math.floor(midi/12) - 1;
  return '<pitch><step>' + st[0] + '</step>' + (st[1] ? '<alter>1</alter>' : '') + '<octave>' + oct + '</octave></pitch>';
}

function itemsXml(items, g, meter, staff, voice){
  var out = [];
  items.forEach(function(it){
    var pieces = splitDuration(it.slot, it.len, g, meter);
    pieces.forEach(function(p, pi){
      var typ = '<type>' + TYPE[p.dur] + '</type>' + (p.dots ? '<dot/>' : '');
      if(it.rest){
        out.push('<note><rest/><duration>' + p.slots + '</duration><voice>' + voice + '</voice>' + typ + '<staff>' + staff + '</staff></note>');
        return;
      }
      var stop = pi > 0 || it.tieFromPrev, start = pi < pieces.length - 1 || it.tieToNext;
      it.midis.forEach(function(m, k){
        var tie = (stop ? '<tie type="stop"/>' : '') + (start ? '<tie type="start"/>' : '');
        var tied = (stop ? '<tied type="stop"/>' : '') + (start ? '<tied type="start"/>' : '');
        out.push('<note>' + (k ? '<chord/>' : '') + pitchXml(m) + '<duration>' + p.slots + '</duration>' + tie +
          '<voice>' + voice + '</voice>' + typ +
          '<staff>' + staff + '</staff>' + (tied ? '<notations>' + tied + '</notations>' : '') + '</note>');
      });
    });
  });
  return out.join('');
}

/* score: buildPianoScore 결과, meta: { title } */
function pianoScoreToMusicXml(score, meta){
  meta = meta || {};
  var g = score.grid, meter = score.meter, barSlots = score.barSlots;
  var x = ['<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="3.1">',
    '<work><work-title>' + esc(meta.title || 'Piano transcription') + '</work-title></work>',
    '<identification><encoding><software>Guitar practice app (auto transcription draft)</software></encoding></identification>',
    '<part-list><score-part id="P1"><part-name>Piano</part-name><score-instrument id="P1-I1"><instrument-name>Acoustic Grand Piano</instrument-name></score-instrument>',
    '<midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument></score-part></part-list>',
    '<part id="P1">'];
  score.measures.forEach(function(m, i){
    x.push('<measure number="' + (i + 1) + '">');
    if(i === 0){
      x.push('<attributes><divisions>' + g + '</divisions><key><fifths>0</fifths></key><time><beats>' + meter + '</beats><beat-type>4</beat-type></time>' +
        '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>');
      if(score.bpm){
        x.push('<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>' + Math.round(score.bpm) +
          '</per-minute></metronome></direction-type>' + (score.swing ? '<direction-type><words>Swing</words></direction-type>' : '') +
          '<staff>1</staff><sound tempo="' + Math.round(score.bpm) + '"/></direction>');
      }
    }
    x.push(itemsXml(m.rh, g, meter, 1, 1));
    x.push('<backup><duration>' + barSlots + '</duration></backup>');
    x.push(itemsXml(m.lh, g, meter, 2, 5));
    x.push('</measure>');
  });
  x.push('</part>', '</score-partwise>');
  return x.join('\n');
}

export { pianoScoreToMusicXml };
