/* 유튜브 영상 소리를 "이 탭 소리 녹음"으로 가져오기.
   - 유튜브 서버에서 파일을 내려받지 않는다. 사용자가 브라우저의 화면 공유 창에서
     이 탭(+탭 오디오 공유)을 직접 고르면, 지금 들리는 소리만 실시간으로 녹음한다.
   - Chrome·Edge 데스크톱에서만 동작 (휴대폰·Safari·Firefox는 탭 오디오 캡처 미지원). */

function tabCaptureSupport(){
  var md = typeof navigator!=="undefined" && navigator.mediaDevices;
  if(!md || !md.getDisplayMedia) return { ok:false, why:"이 브라우저는 탭 소리 녹음을 지원하지 않아요 (PC의 Chrome·Edge에서 가능)" };
  if(typeof MediaRecorder==="undefined") return { ok:false, why:"이 브라우저는 녹음(MediaRecorder)을 지원하지 않아요" };
  var ua = navigator.userAgent||"";
  if(/Android|iPhone|iPad|Mobile/i.test(ua)) return { ok:false, why:"휴대폰 브라우저는 탭 소리 녹음을 지원하지 않아요 — PC의 Chrome·Edge에서 해주세요" };
  if(!/Chrome|Chromium|Edg\//.test(ua) || /Firefox/.test(ua)) return { ok:true, warn:"Chrome·Edge에서 가장 잘 돼요. 이 브라우저는 탭 오디오가 빠질 수 있어요" };
  return { ok:true };
}

function pickMime(){
  var c = ["audio/webm;codecs=opus","audio/webm","audio/mp4"];
  for(var i=0;i<c.length;i++){ try{ if(MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(c[i])) return c[i]; }catch(e){} }
  return "";
}

/* 사용자 클릭 안에서 호출. 성공하면 녹음기 객체를 돌려준다. */
function startTabCapture(){
  var opts = {
    video: true, /* 탭 캡처는 영상 트랙이 필수 — 녹음에는 쓰지 않음 */
    audio: { echoCancellation:false, noiseSuppression:false, autoGainControl:false, suppressLocalAudioPlayback:false },
    preferCurrentTab: true, selfBrowserSurface: "include", surfaceSwitching: "exclude",
    systemAudio: "exclude", monitorTypeSurfaces: "exclude"
  };
  return navigator.mediaDevices.getDisplayMedia(opts).then(function(stream){
    var at = stream.getAudioTracks();
    if(!at.length){
      stream.getTracks().forEach(function(t){ t.stop(); });
      var err = new Error("탭 오디오가 공유되지 않았어요. 공유 창에서 '이 탭'을 고르고 '탭 오디오도 공유'를 켜 주세요.");
      err.code = "no-audio"; throw err;
    }
    var mime = pickMime();
    var rec = new MediaRecorder(new MediaStream(at), mime ? { mimeType:mime, audioBitsPerSecond:192000 } : { audioBitsPerSecond:192000 });
    var chunks = [];
    var endedCb = null;
    rec.ondataavailable = function(ev){ if(ev.data && ev.data.size) chunks.push(ev.data); };
    /* 사용자가 브라우저의 "공유 중지"를 누르면 끝 */
    stream.getTracks().forEach(function(t){ t.addEventListener("ended", function(){ if(endedCb) endedCb(); }); });
    var started = 0;
    var api = {
      mime: rec.mimeType || mime || "audio/webm",
      start: function(){ rec.start(1000); started = performance.now(); },
      pause: function(){ if(rec.state==="recording") rec.pause(); },
      resume: function(){ if(rec.state==="paused") rec.resume(); },
      state: function(){ return rec.state; },
      onEnded: function(fn){ endedCb = fn; },
      /* 끝내고 Blob 반환 */
      stop: function(){
        return new Promise(function(res){
          function done(){
            stream.getTracks().forEach(function(t){ t.stop(); });
            res(new Blob(chunks, { type: api.mime.split(";")[0] }));
          }
          if(rec.state==="inactive"){ done(); return; }
          rec.onstop = done; try{ rec.stop(); }catch(e){ done(); }
        });
      },
      cancel: function(){ try{ if(rec.state!=="inactive") rec.stop(); }catch(e){} stream.getTracks().forEach(function(t){ t.stop(); }); }
    };
    return api;
  });
}

/* 유튜브 시간 ↔ 녹음 파일 시간 */
function videoTimeFor(audioTime, ytStart, offset){ return (ytStart||0) + audioTime + (offset||0); }

export { tabCaptureSupport, startTabCapture, videoTimeFor };
