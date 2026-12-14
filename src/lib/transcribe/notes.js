/* 모델 출력(평탄 배열) → 음표 목록. 임계값만 바꿔 빠르게 다시 계산 가능 */
import { outputToNotesPoly, noteFramesToTime } from '@spotify/basic-pitch/esm/toMidi.js';

function rows(flat, n, w){
  var out = new Array(n);
  for(var i=0; i<n; i++) out[i] = Array.prototype.slice.call(flat.subarray(i*w, (i+1)*w));
  return out;
}

/* raw: { n, nb, frames, onsets }, params: { onset(0.5), frame(0.3), minLenMs(58), offset(초, 잘라낸 구간 시작) } */
function extractNotes(raw, params){
  params = params || {};
  var minFrames = Math.max(1, Math.round((params.minLenMs || 58) / (1000*256/22050)));
  var notes = outputToNotesPoly(
    rows(raw.frames, raw.n, raw.nb), rows(raw.onsets, raw.n, raw.nb), /* 내부에서 배열을 고치므로 매번 새로 만든다 */
    params.onset == null ? 0.5 : params.onset,
    params.frame == null ? 0.3 : params.frame,
    minFrames, true,
    1400, 75,   /* 기타 음역 근처만 (Hz) */
    true, 11);
  var off = params.offset || 0;
  return noteFramesToTime(notes).map(function(n){
    return { start: n.startTimeSeconds + off, dur: n.durationSeconds, midi: n.pitchMidi, amp: n.amplitude };
  }).sort(function(a,b){ return a.start - b.start || a.midi - b.midi; });
}

export { extractNotes };
