/* VexFlow로 오선보(기타 표기: 실음보다 한 옥타브 위, 8vb 높은음자리표) + 타브를 그린다.
   이 모듈은 악보 패널을 열 때만 불러온다(번들 분리). */
import { Renderer, Stave, TabStave, StaveNote, TabNote, GhostNote, Voice, Formatter, Accidental,
  Beam, Dot, StaveTie, StaveConnector } from 'vexflow/bravura';
import { splitDuration } from './score.js';

var NAMES = ['c','c#','d','d#','e','f','f#','g','g#','a','a#','b'];
function keyOf(midi){ var w = midi + 12; /* 기타 악보는 한 옥타브 위로 적음 */ return NAMES[w % 12] + '/' + (Math.floor(w/12) - 1); }

function durStr(p, rest){ return p.dur + (p.dots ? 'd' : '') + (rest ? 'r' : ''); }

/* score: buildScore 결과, tab: assignTab 결과
   opts: { width, onTabNoteClick(evId, midi), onMeasureClick(measure), highlightEv } */
function renderScore(el, score, tab, opts){
  opts = opts || {};
  el.innerHTML = '';
  var W = Math.max(320, opts.width || el.clientWidth || 800);
  var perRow = W >= 980 ? 4 : (W >= 620 ? 2 : 1);
  var rows = Math.ceil(score.measures.length / perRow);
  var ROW_H = 250, TOP = 30;
  var renderer = new Renderer(el, Renderer.Backends.SVG);
  renderer.resize(W, TOP + rows*ROW_H + 10);
  var ctx = renderer.getContext();
  var g = score.grid, meter = score.meter;
  var timeSig = meter + '/4';
  var clickTargets = []; /* { el, ev, positions[], tabStave } */
  var measureTargets = [];
  var pendingTie = null; /* 마디를 넘는 붙임줄: 앞 마디 마지막 음 */

  if(score.bpm){
    ctx.save(); ctx.setFont('Arial', 12, 'bold');
    ctx.fillText('♩ = ' + Math.round(score.bpm) + (score.swing ? '   셔플(스윙): 8분음표를 길게-짧게' : ''), 12, 18);
    ctx.restore();
  }

  for(var r=0; r<rows; r++){
    var ms = score.measures.slice(r*perRow, (r+1)*perRow);
    var x = 10, y = TOP + r*ROW_H;
    var clefExtra = 60, mw = Math.floor((W - 20 - clefExtra) / perRow);
    pendingTie = null; /* 줄이 바뀌면 붙임줄은 끊어 그림 */
    ms.forEach(function(m, mi){
      var w = mw + (mi === 0 ? clefExtra : 0);
      var stave = new Stave(x, y, w);
      var tstave = new TabStave(x, y + 95, w);
      if(mi === 0){
        stave.addClef('treble', 'default', '8vb');
        tstave.addClef('tab');
        if(r === 0) stave.addTimeSignature(timeSig);
      }
      stave.setMeasure(m.number);
      stave.setContext(ctx).draw(); tstave.setContext(ctx).draw();
      if(mi === 0) new StaveConnector(stave, tstave).setType('single').setContext(ctx).draw();
      new StaveConnector(stave, tstave).setType('singleRight').setContext(ctx).draw();

      var notes = [], tnotes = [], ties = [];
      m.items.forEach(function(it){
        var pieces = splitDuration(it.slot, it.len, g, meter);
        var prev = null;
        pieces.forEach(function(p, pi){
          var sn, tn;
          if(it.rest){
            sn = new StaveNote({ keys: ['b/4'], duration: durStr(p, true) });
            tn = new GhostNote({ duration: durStr(p) });
          }else{
            sn = new StaveNote({ keys: it.midis.map(keyOf), duration: durStr(p), autoStem: true });
            var showTab = pi === 0 && !it.tieFromPrev;
            if(showTab){
              var pos = (tab[it.ev] || []).map(function(n){ return { str: n.string, fret: n.fret }; });
              tn = pos.length ? new TabNote({ positions: pos, duration: durStr(p) }) : new GhostNote({ duration: durStr(p) });
              if(pos.length) clickTargets.push({ note: tn, ev: it.ev, notes: tab[it.ev] || [], tstave: tstave });
            }else tn = new GhostNote({ duration: durStr(p) });
            if(prev) ties.push(new StaveTie({ firstNote: prev, lastNote: sn, firstIndexes: it.midis.map(function(_,k){return k;}), lastIndexes: it.midis.map(function(_,k){return k;}) }));
            else if(pi === 0 && it.tieFromPrev && pendingTie && pendingTie.midis.join() === it.midis.join()){
              ties.push(new StaveTie({ firstNote: pendingTie.note, lastNote: sn, firstIndexes: it.midis.map(function(_,k){return k;}), lastIndexes: it.midis.map(function(_,k){return k;}) }));
            }
            prev = sn;
          }
          if(p.dots){ Dot.buildAndAttach([sn], { all: true }); if(tn instanceof TabNote) { /* 타브는 점 생략 */ } }
          notes.push(sn); tnotes.push(tn);
        });
        if(!it.rest && it.tieToNext) pendingTie = { note: prev, midis: it.midis };
        else if(!it.rest) pendingTie = null;
      });
      var voice = new Voice({ numBeats: meter, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(notes);
      var tvoice = new Voice({ numBeats: meter, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(tnotes);
      Accidental.applyAccidentals([voice], 'C');
      var beams = [];
      try{ beams = Beam.applyAndGetBeams(voice); }catch(e){}
      new Formatter().joinVoices([voice]).joinVoices([tvoice]).formatToStave([voice, tvoice], stave);
      voice.draw(ctx, stave); tvoice.draw(ctx, tstave);
      beams.forEach(function(b){ b.setContext(ctx).draw(); });
      ties.forEach(function(t){ try{ t.setContext(ctx).draw(); }catch(e){} });
      measureTargets.push({ x: x, y: y, w: w, m: m });
      x += w;
    });
  }

  var svg = el.querySelector('svg');
  if(svg){
    svg.style.maxWidth = '100%'; svg.style.height = 'auto';
    /* 타브 음 클릭 → 줄 바꾸기 (가까운 줄의 음) */
    if(opts.onTabNoteClick){
      clickTargets.forEach(function(ct){
        var node = ct.note.getSVGElement && ct.note.getSVGElement();
        if(!node) return;
        node.style.cursor = 'pointer';
        node.addEventListener('click', function(evt){
          var pt = svg.createSVGPoint(); pt.x = evt.clientX; pt.y = evt.clientY;
          var p = pt.matrixTransform(svg.getScreenCTM().inverse());
          var best = null, bd = Infinity;
          ct.notes.forEach(function(n){ var yy = ct.tstave.getYForLine(n.string - 1); var d = Math.abs(yy - p.y); if(d < bd){ bd = d; best = n; } });
          if(best) opts.onTabNoteClick(ct.ev, best.midi);
        });
      });
    }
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

export { renderScore, keyOf };
