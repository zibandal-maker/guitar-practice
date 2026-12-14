/* ========================================================================
   솔로 엔진 (순수 계산 — 테스트 가능)
   1) 스윙 시간 변환: 셔플·스윙 곡에서 8분음표 뒷박을 3연음 위치(2/3)로 민다.
      예전엔 셔플 백킹 위에 솔로를 똑같은 간격(스트레이트)으로 재생해 박이 어색하게 들렸다.
   2) 재생 일정 계산: 음 목록 → [{i, t, dur, muted}] (한 바퀴, 12마디 = 정확히 48박)
      예전엔 루프마다 1박을 더 쉬어 2바퀴째부터 백킹과 어긋났다.
   3) 12바 블루스 솔로 생성기: 코드 진행을 따라가는 규칙 기반.
      - 마디 1·3박(강박)은 그 마디 코드의 코드톤에 착지
      - 음계 안에서 1~2칸 위주로 움직이고 큰 도약은 드물게
      - 2마디 단위 문장: 앞 마디는 말하고(call) 뒷 마디는 긴 음+쉼표로 숨쉬기(response)
      - 5~6마디는 1~2마디 리듬을 다시 쓰되 IV 코드에 맞춰 음을 옮김 (블루스의 AAB 형식)
      - 11마디는 근음 착지, 12마디(V)는 5음으로 끝내 다음 바퀴로 넘어가게
      - 해머온/풀오프는 같은 줄에서만, 벤딩은 목표음이 음계 안일 때만
   ======================================================================== */
import { seededRandom } from './audioEngine.js';
import { OPEN_MIDI } from './pluck.js';

var SWING_STYLES = { shuffle: 1, swing: 1, slowblues: 1 };

/* 16분 단위 위치 → 박 단위 위치 (스윙이면 박 안에서 앞 8분이 2/3, 뒤 8분이 1/3 차지) */
function swingBeats(pos16, swing){
  var beats = pos16 / 4;
  if(!swing) return beats;
  var b = Math.floor(beats), f = beats - b;
  var r = 2 / 3;
  var g = f < 0.5 ? f / 0.5 * r : r + (f - 0.5) / 0.5 * (1 - r);
  return b + g;
}

/* notes: [{d, rest, bar, ...}] (마디 순서대로 이어진 목록)
   opts: bpm, style, callResp(true면 3-4·7-8·11-12마디는 소리 없이 '내 차례')
   반환: { events:[{i, t, dur, muted}], length(초, 한 바퀴) } — t는 바퀴 시작 기준 */
function soloSchedule(notes, opts){
  var bpm = opts.bpm || 80, sec = 60 / bpm;
  var swing = !!SWING_STYLES[opts.style];
  var pos = 0, ev = [];
  for(var i = 0; i < notes.length; i++){
    var n = notes[i], d = n.d || 0;
    var t0 = swingBeats(pos, swing) * sec, t1 = swingBeats(pos + d, swing) * sec;
    var bar = n.bar != null ? n.bar : Math.floor(pos / 16);
    var muted = !!opts.callResp && (Math.floor(bar / 2) % 2 === 1);
    ev.push({ i: i, t: t0, dur: Math.max(0.03, t1 - t0), muted: muted, rest: !!n.rest });
    pos += d;
  }
  return { events: ev, length: (pos / 4) * sec, beats: pos / 4 };
}

/* ---------------- 생성기 ---------------- */
var A2 = 45; /* 기준 키 A (5프렛 박스) */
var POOL = [
  { s: 0, f: 5 }, { s: 0, f: 8 }, { s: 1, f: 5 }, { s: 1, f: 7 }, { s: 2, f: 5 }, { s: 2, f: 7 },
  { s: 3, f: 5 }, { s: 3, f: 7 }, { s: 4, f: 5 }, { s: 4, f: 8 }, { s: 5, f: 5 }, { s: 5, f: 8 }
].map(function(p){ var m = OPEN_MIDI[p.s] + p.f; return { s: p.s, f: p.f, midi: m, pc: (m - A2) % 12 }; })
 .sort(function(a, b){ return a.midi - b.midi; });
/* 블루노트 ♭5 (E♭): A줄 6프렛, G줄 8프렛 */
var BLUE = [{ s: 1, f: 6 }, { s: 3, f: 8 }].map(function(p){ var m = OPEN_MIDI[p.s] + p.f; return { s: p.s, f: p.f, midi: m, pc: 6, blue: true }; });
var SCALE_PCS = { 0: 1, 3: 1, 5: 1, 7: 1, 10: 1 };

/* 코드(키 기준 반음) → 착지 우선 음 (풀 안에 있는 음만) */
function chordTargets(c){
  c = ((c % 12) + 12) % 12;
  var t = {}; t[c] = 1; t[(c + 7) % 12] = 1; t[(c + 10) % 12] = 1;
  if(c === 0) t[3] = 1; /* I에서는 ♭3(블루스 3도)도 착지음으로 */
  return t;
}
function nearestTarget(idx, targets){
  var best = -1, bd = 99;
  for(var i = 0; i < POOL.length; i++){
    if(!targets[POOL[i].pc]) continue;
    var d = Math.abs(i - idx) + (i < idx ? 0.01 : 0); /* 같으면 위쪽보다 아래쪽 */
    if(d < bd){ bd = d; best = i; }
  }
  return best < 0 ? idx : best;
}

var CALL_RHYTHMS = [[2,2,2,2,4,4],[3,1,2,2,4,4],[2,2,4,2,2,4],[4,2,2,4,4],[2,2,2,2,2,2,4],[4,2,2,2,2,4]];
var RESP_RHYTHMS = [[4,4,8],[2,2,4,8],[6,2,8],[8,8],[4,2,2,8]];

function JN(s, f, d, art){ return { s: s, f: f, d: d, art: art || "" }; }
function JR(d){ return { rest: true, d: d }; }

/* opts: seed, density(0~1), blue(true), chords(12개), style, bpm */
function generate12BarSolo(opts){
  opts = opts || {};
  var rnd = seededRandom(opts.seed || Math.floor(Math.random() * 1e9));
  var density = opts.density == null ? 0.75 : opts.density;
  var useBlue = opts.blue !== false;
  var chords = opts.chords || [0,0,0,0, 5,5,0,0, 7,5,0,7];
  function pick(arr){ return arr[Math.floor(rnd() * arr.length)]; }

  /* 문장 리듬: 6개의 2마디 문장. 3번째 문장(5~6마디)은 1번째 리듬 재사용 */
  var phraseR = [];
  for(var ph = 0; ph < 6; ph++){
    if(ph === 2){ phraseR.push(phraseR[0]); continue; }
    phraseR.push([pick(CALL_RHYTHMS), pick(RESP_RHYTHMS)]);
  }
  var idx = 4 + Math.floor(rnd() * 3); /* 가운데 음역에서 시작 */
  var firstPhraseSteps = [];           /* 5~6마디에서 윤곽을 다시 쓰려고 기록 */
  var bars = [];
  var prevNote = null;

  for(var b = 0; b < 12; b++){
    var ph2 = Math.floor(b / 2), isResp = b % 2 === 1;
    var rhythm = phraseR[ph2][isResp ? 1 : 0];
    var targets = chordTargets(chords[b] || 0);
    var bar = [], pos = 0;
    for(var k = 0; k < rhythm.length; k++){
      var d = rhythm[k];
      var strong = (pos === 0 || pos === 8);
      var lastOfResp = isResp && k === rhythm.length - 1;
      /* 쉼표: 응답 마디 끝은 자주 쉬고, 그 밖엔 밀도에 따라 가끔 */
      var restP = lastOfResp ? 0.55 : (strong ? 0.05 : (1 - density) * 0.6);
      if(b === 11 && lastOfResp) restP = 0; /* 마지막 음은 꼭 낸다 */
      if(k > 0 && rnd() < restP && !(b === 10 && k === 0)){ bar.push(JR(d)); pos += d; continue; }

      var step;
      if(ph2 === 2 && firstPhraseSteps.length){ step = firstPhraseSteps.shift(); } /* 같은 윤곽 */
      else {
        var r = rnd();
        step = r < 0.12 ? 0 : (r < 0.62 ? 1 : (r < 0.87 ? 2 : 3));
        var dir = rnd() < 0.5 ? -1 : 1;
        if(idx <= 2) dir = 1; else if(idx >= POOL.length - 3) dir = -1; /* 가장자리에선 안쪽으로 */
        step *= dir;
        if(ph2 === 0) firstPhraseSteps.push(step);
      }
      var ni = Math.max(0, Math.min(POOL.length - 1, idx + step));
      if(strong || lastOfResp) ni = nearestTarget(ni, targets);
      if(b === 10 && pos === 0){ ni = nearestTarget(ni, { 0: 1 }); }          /* 11마디 1박: 근음 */
      if(b === 11 && k === rhythm.length - 1){ ni = nearestTarget(ni, { 7: 1 }); } /* 끝: 5음(E) */
      var note = POOL[ni];

      /* 블루노트 경과음: D↔E 사이를 지날 때 짧은 음으로 */
      if(useBlue && !strong && !lastOfResp && d <= 2 && prevNote && rnd() < 0.3){
        var bl = BLUE.filter(function(x){ return Math.abs(x.midi - prevNote.midi) <= 2 && Math.abs(x.midi - note.midi) <= 2 && x.midi !== note.midi; })[0];
        if(bl) note = bl;
      }

      var art = "";
      var sameStr = prevNote && prevNote.s === note.s && prevNote.f !== note.f;
      if(d >= 4 && SCALE_PCS[(note.pc + 2) % 12] && note.s >= 2 && rnd() < 0.3){ art = "b"; }
      else if(d >= 6 && rnd() < 0.5){ art = "~"; }
      else if(sameStr && d <= 2 && Math.abs(note.f - prevNote.f) <= 3 && rnd() < 0.45){ art = note.f > prevNote.f ? "h" : "p"; }
      else if(sameStr && note.f - prevNote.f >= 2 && d >= 2 && rnd() < 0.25){ art = "/"; }
      if(lastOfResp && d >= 8 && !art) art = "~";

      bar.push(JN(note.s, note.f, d, art));
      if(!note.blue) idx = ni;
      prevNote = note; pos += d;
    }
    bars.push(bar);
  }
  return {
    id: "solo_generated", name: "AI 생성 솔로", level: "생성", style: opts.style || "shuffle",
    scale: useBlue ? "blues" : "minPenta", bpm: opts.bpm || 90, chords: chords,
    desc: "규칙 기반 생성 — 강박은 코드톤 착지 · 2마디 문장(묻고 답하기) · 5마디에서 앞 문장 다시 쓰기 · 끝은 5음으로 넘김.",
    bars: bars, generated: true
  };
}

export { swingBeats, soloSchedule, generate12BarSolo, chordTargets, POOL as GEN_POOL, SWING_STYLES };
