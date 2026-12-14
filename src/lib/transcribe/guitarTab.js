/* 음 높이 → 기타 줄/프렛 배치 (표준 튜닝). 정답이 하나가 아니라서 추정이며, 사용자가 줄을 바꿀 수 있다.
   비용: 화음 안 손 벌림 + 앞 이벤트와의 손 이동 + 높은 프렛 약간 불리 + 개방현 약간 유리 */
var TUNING = [64, 59, 55, 50, 45, 40]; /* 1번줄(high E) → 6번줄(low E), MIDI */
var MAX_FRET = 20;

function positionsFor(midi){
  var out = [];
  for(var s=0; s<6; s++){ var f = midi - TUNING[s]; if(f >= 0 && f <= MAX_FRET) out.push({ string: s+1, fret: f }); }
  return out;
}

/* 화음의 가능한 운지 후보 (서로 다른 줄) */
function chordCandidates(midis, limit){
  var opts = midis.map(positionsFor), res = [];
  if(opts.some(function(o){ return !o.length; })){
    /* 범위 밖 음은 빼고 진행 */
    var keep = []; midis.forEach(function(m,i){ if(opts[i].length) keep.push(i); });
    opts = keep.map(function(i){ return opts[i]; });
    midis = keep.map(function(i){ return midis[i]; });
    if(!opts.length) return [{ notes: [], cost: 0, center: null }];
  }
  function rec(i, used, cur){
    if(res.length > 400) return;
    if(i === opts.length){ res.push(cur.slice()); return; }
    for(var k=0; k<opts[i].length; k++){
      var p = opts[i][k]; if(used[p.string]) continue;
      used[p.string] = 1; cur.push({ midi: midis[i], string: p.string, fret: p.fret });
      rec(i+1, used, cur);
      cur.pop(); used[p.string] = 0;
    }
  }
  rec(0, {}, []);
  if(!res.length){ /* 줄이 모자람: 가장 높은 음부터 6개만 */
    return chordCandidates(midis.slice(-6), limit);
  }
  var scored = res.map(function(ns){
    var fr = ns.filter(function(n){ return n.fret > 0; }).map(function(n){ return n.fret; });
    var lo = fr.length ? Math.min.apply(null, fr) : 0, hi = fr.length ? Math.max.apply(null, fr) : 0;
    var span = hi - lo;
    var cost = Math.max(0, span - 3)*3 + span*0.5;
    ns.forEach(function(n){ cost += n.fret > 12 ? (n.fret-12)*0.15 : 0; if(n.fret === 0) cost -= 0.3; });
    /* 화음이면 낮은 음이 낮은 줄(큰 번호)에 오도록 */
    for(var a=0; a<ns.length; a++) for(var b=a+1; b<ns.length; b++){
      if((ns[a].midi < ns[b].midi) !== (ns[a].string > ns[b].string)) cost += 2;
    }
    return { notes: ns, cost: cost, center: fr.length ? (lo+hi)/2 : null };
  });
  scored.sort(function(a,b){ return a.cost - b.cost; });
  return scored.slice(0, limit || 24);
}

/* events: [{ id, midis[] }] (시간순). overrides: { evId: { midi: string } } 사용자가 고른 줄
   반환: { evId: [{midi,string,fret}] } */
function assignTab(events, overrides){
  overrides = overrides || {};
  var layers = events.map(function(ev){
    var c = chordCandidates(ev.midis);
    var ov = overrides[ev.id];
    if(ov){
      var f = c.filter(function(cd){ return cd.notes.every(function(n){ return !ov[n.midi] || ov[n.midi] === n.string; }); });
      if(!f.length){ /* 후보 상한에 걸려 빠졌을 수 있음 → 넓게 다시 */
        f = chordCandidates(ev.midis, 400).filter(function(cd){ return cd.notes.every(function(n){ return !ov[n.midi] || ov[n.midi] === n.string; }); });
      }
      if(f.length) c = f;
    }
    return c;
  });
  /* 비터비 */
  var prevCost = null, back = [];
  var lastCenter = 3;
  layers.forEach(function(cands, li){
    var cur = [], bk = [];
    cands.forEach(function(cd, k){
      var best = Infinity, arg = -1;
      if(!prevCost){ best = cd.cost + (cd.center == null ? 0 : Math.abs(cd.center - lastCenter)*0.15); }
      else{
        layers[li-1].forEach(function(pc, j){
          var move = (cd.center == null || pc.center == null) ? 0 : Math.abs(cd.center - pc.center);
          var c = prevCost[j] + cd.cost + (move > 4 ? move*0.8 : move*0.35);
          if(c < best){ best = c; arg = j; }
        });
      }
      cur.push(best); bk.push(arg);
    });
    prevCost = cur; back.push(bk);
  });
  var out = {};
  if(!layers.length) return out;
  var k = 0; for(var i=1; i<prevCost.length; i++) if(prevCost[i] < prevCost[k]) k = i;
  for(var li=layers.length-1; li>=0; li--){
    out[events[li].id] = layers[li][k].notes;
    k = back[li][k];
  }
  return out;
}

/* 줄 바꾸기: 해당 음의 다음 가능한 줄 (화음의 다른 음과 겹치지 않게) */
function nextStringFor(midi, current, usedStrings){
  var ps = positionsFor(midi).map(function(p){ return p.string; }).filter(function(s){ return s === current || usedStrings.indexOf(s) < 0; });
  if(ps.length <= 1) return current;
  var i = ps.indexOf(current);
  return ps[(i+1) % ps.length];
}

/* ASCII 타브 (복사용) */
function asciiTab(score, tab){
  var lines = [], perRow = 4;
  var names = ['e','B','G','D','A','E'];
  for(var r=0; r<score.measures.length; r+=perRow){
    var rows = names.map(function(n){ return n + '|'; });
    score.measures.slice(r, r+perRow).forEach(function(m){
      m.items.forEach(function(it){
        var w = Math.max(2, it.len*(score.grid === 4 ? 2 : 4));
        var cells = ['', '', '', '', '', ''];
        if(!it.rest && !it.tieFromPrev){
          (tab[it.ev] || []).forEach(function(n){ cells[n.string-1] = String(n.fret); });
        }
        for(var s=0; s<6; s++){
          var c = cells[s]; rows[s] += c + new Array(Math.max(1, w - c.length) + 1).join('-');
        }
      });
      for(var s2=0; s2<6; s2++) rows[s2] += '|';
    });
    lines.push('마디 ' + score.measures[r].number + '~');
    lines = lines.concat(rows); lines.push('');
  }
  return lines.join('\n');
}

export { TUNING, positionsFor, chordCandidates, assignTab, nextStringFor, asciiTab };
