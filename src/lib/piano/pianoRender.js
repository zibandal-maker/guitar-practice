/* VexFlow 큰보표(높은음자리표+낮은음자리표, 실음 그대로). 피아노 채보 패널을 열 때만 불러온다. */
import { Renderer, Stave, StaveNote, Voice, Formatter, Accidental, Beam, Dot, StaveTie, StaveConnector } from 'vexflow/bravura';
import { splitDuration } from '../transcribe/score.js';

var NAMES = ['c','c#','d','d#','e','f','f#','g','g#','a','a#','b'];
function keyOf(midi){ return NAMES[midi % 12] + '/' + (Math.floor(midi/12) - 1); }
function durStr(p, rest){ return p.dur + (p.dots ? 'd' : '') + (rest ? 'r' : ''); }

/* 한 오선의 음표들 (붙임줄 상태는 st.pending으로 마디 사이에 넘김) */
function staffNotes(items, clef, g, meter, st){
  var notes = [], ties = [];
  items.forEach(function(it){
    var pieces = splitDuration(it.slot, it.len, g, meter), prev = null;
    pieces.forEach(function(p, pi){
      var sn;
      if(it.rest) sn = new StaveNote({ keys: [clef === 'bass' ? 'd/3' : 'b/4'], duration: durStr(p, true), clef: clef });
      else{
        sn = new StaveNote({ keys: it.midis.map(keyOf), duration: durStr(p), clef: clef, autoStem: true });
        var idx = it.midis.map(function(_, k){ return k; });
        if(prev) ties.push(new StaveTie({ firstNote: prev, lastNote: sn, firstIndexes: idx, lastIndexes: idx }));
        else if(pi === 0 && it.tieFromPrev && st.pending && st.pending.midis.join() === it.midis.join())
          ties.push(new StaveTie({ firstNote: st.pending.note, lastNote: sn, firstIndexes: idx, lastIndexes: idx }));
        prev = sn;
      }
      if(p.dots) Dot.buildAndAttach([sn], { all: true });
      notes.push(sn);
    });
    if(!it.rest) st.pending = it.tieToNext ? { note: prev, midis: it.midis } : null;
  });
  return { notes: notes, ties: ties };
}

/* score: buildPianoScore 결과. opts: { width, onMeasureClick(measure) } */
function renderPianoScore(el, score, opts){
  opts = opts || {};
  el.innerHTML = '';
  var W = Math.max(320, opts.width || el.clientWidth || 800);
  var perRow = W >= 980 ? 4 : (W >= 620 ? 2 : 1);
  var rows = Math.ceil(score.measures.length / perRow);
  var ROW_H = 270, TOP = 34, GAP = 110;
  var renderer = new Renderer(el, Renderer.Backends.SVG);
  renderer.resize(W, TOP + rows*ROW_H + 10);
  var ctx = renderer.getContext();
  var g = score.grid, meter = score.meter, timeSig = meter + '/4';
  var measureTargets = [];
  if(score.bpm){
    ctx.save(); ctx.setFont('Arial', 12, 'bold');
    ctx.fillText('♩ = ' + Math.round(score.bpm) + (score.swing ? '   Swing (8분음표를 길게-짧게)' : ''), 12, 18);
    ctx.restore();
  }
  for(var r = 0; r < rows; r++){
    var ms = score.measures.slice(r*perRow, (r+1)*perRow);
    var x = 24, y = TOP + r*ROW_H, clefExtra = 64, mw = Math.floor((W - 34 - clefExtra) / perRow);
    var stT = { pending: null }, stB = { pending: null };
    ms.forEach(function(m, mi){
      var w = mw + (mi === 0 ? clefExtra : 0);
      var top = new Stave(x, y, w), bot = new Stave(x, y + GAP, w);
      if(mi === 0){
        top.addClef('treble'); bot.addClef('bass');
        if(r === 0){ top.addTimeSignature(timeSig); bot.addTimeSignature(timeSig); }
      }
      top.setMeasure(m.number);
      var sx = Math.max(top.getNoteStartX(), bot.getNoteStartX()); top.setNoteStartX(sx); bot.setNoteStartX(sx);
      top.setContext(ctx).draw(); bot.setContext(ctx).draw();
      if(mi === 0){
        new StaveConnector(top, bot).setType('brace').setContext(ctx).draw();
        new StaveConnector(top, bot).setType('singleLeft').setContext(ctx).draw();
      }
      new StaveConnector(top, bot).setType('singleRight').setContext(ctx).draw();
      var a = staffNotes(m.rh, 'treble', g, meter, stT), b = staffNotes(m.lh, 'bass', g, meter, stB);
      var vT = new Voice({ numBeats: meter, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(a.notes);
      var vB = new Voice({ numBeats: meter, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(b.notes);
      Accidental.applyAccidentals([vT], 'C'); Accidental.applyAccidentals([vB], 'C');
      var beams = [];
      try{ beams = beams.concat(Beam.applyAndGetBeams(vT)); }catch(e){}
      try{ beams = beams.concat(Beam.applyAndGetBeams(vB)); }catch(e){}
      new Formatter().joinVoices([vT]).joinVoices([vB]).format([vT, vB], top.getNoteEndX() - sx - 10);
      vT.draw(ctx, top); vB.draw(ctx, bot);
      beams.forEach(function(bm){ bm.setContext(ctx).draw(); });
      a.ties.concat(b.ties).forEach(function(t){ try{ t.setContext(ctx).draw(); }catch(e){} });
      measureTargets.push({ x: x, y: y, m: m });
      x += w;
    });
  }
  var svg = el.querySelector('svg');
  if(svg){
    svg.style.maxWidth = '100%'; svg.style.height = 'auto';
    if(opts.onMeasureClick){
      measureTargets.forEach(function(mt){
        var rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', mt.x + 2); rect.setAttribute('y', mt.y + 8); rect.setAttribute('width', 34); rect.setAttribute('height', 16);
        rect.setAttribute('fill', 'transparent'); rect.setAttribute('stroke', 'none'); rect.style.cursor = 'pointer';
        var title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = mt.m.number + '마디부터 재생';
        rect.appendChild(title);
        rect.addEventListener('click', function(){ opts.onMeasureClick(mt.m); });
        svg.appendChild(rect);
      });
    }
  }
  return { rows: rows, perRow: perRow };
}

export { renderPianoScore, keyOf };
