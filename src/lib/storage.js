/* 영속화: localStorage + IndexedDB */
function loadJamFavs(){ try{ var r=localStorage.getItem("gtr_jam_fav"); return r?JSON.parse(r):[]; }catch(e){ return []; } }
function saveJamFavs(arr){ try{ localStorage.setItem("gtr_jam_fav", JSON.stringify(arr.slice(-30))); }catch(e){} }
function loadSessions(){
  try{ var r=localStorage.getItem("gtr5"); return r?JSON.parse(r):[]; }catch(e){ return []; }
}
function saveSessions(arr){
  try{ localStorage.setItem("gtr5", JSON.stringify(arr.slice(-100))); }catch(e){}
}

function loadCustomPatterns(){ try{var r=localStorage.getItem("gtr_custpat"); return r?JSON.parse(r):[];}catch(e){return [];} }
function saveCustomPatterns(arr){ try{localStorage.setItem("gtr_custpat",JSON.stringify(arr.slice(0,8)));}catch(e){} }
/* v2: 파트 분리 결과(stems) 저장소 추가. 기존 tracks 저장소는 그대로 유지 */
var GDB={ name:"GuitarTrackerDB", store:"tracks", stemStore:"stems", db:null };
function idbOpen(){
  return new Promise(function(resolve,reject){
    if(GDB.db){ resolve(GDB.db); return; }
    var req=indexedDB.open(GDB.name,2);
    req.onupgradeneeded=function(ev){
      var db=ev.target.result;
      if(!db.objectStoreNames.contains(GDB.store)) db.createObjectStore(GDB.store,{keyPath:"id"});
      if(!db.objectStoreNames.contains(GDB.stemStore)) db.createObjectStore(GDB.stemStore,{keyPath:"id"});
    };
    req.onblocked=function(){ /* 다른 탭이 옛 버전으로 열려 있음: 그 탭을 닫으면 진행 */ };
    req.onsuccess=function(ev){ GDB.db=ev.target.result; resolve(GDB.db); };
    req.onerror=function(){ reject(req.error); };
  });
}
function idbPut(rec){
  return idbOpen().then(function(db){
    return new Promise(function(res,rej){
      var tx=db.transaction(GDB.store,"readwrite");
      tx.objectStore(GDB.store).put(rec);
      tx.oncomplete=function(){res();}; tx.onerror=function(){rej(tx.error);};
    });
  });
}
function idbGetAll(){
  return idbOpen().then(function(db){
    return new Promise(function(res,rej){
      var tx=db.transaction(GDB.store,"readonly");
      var rq=tx.objectStore(GDB.store).getAll();
      rq.onsuccess=function(){ res(rq.result||[]); }; rq.onerror=function(){rej(rq.error);};
    });
  });
}
/* 단일 트랙(buffer 포함) 조회 — 재생 시 lazy 로드용 */
function idbGet(id){
  return idbOpen().then(function(db){
    return new Promise(function(res,rej){
      var tx=db.transaction(GDB.store,"readonly");
      var rq=tx.objectStore(GDB.store).get(id);
      rq.onsuccess=function(){ res(rq.result||null); }; rq.onerror=function(){rej(rq.error);};
    });
  });
}
/* 메타만(buffer 제외) 조회 — 커서로 가벼운 필드만 추출 */
function idbGetMeta(){
  return idbOpen().then(function(db){
    return new Promise(function(res,rej){
      var tx=db.transaction(GDB.store,"readonly");
      var rq=tx.objectStore(GDB.store).openCursor();
      var out=[];
      rq.onsuccess=function(ev){
        var cur=ev.target.result;
        if(cur){ var v=cur.value; out.push({id:v.id,name:v.name,type:v.type,order:v.order||0,analysis:v.analysis||null,transcription:v.transcription||null,pianoTranscription:v.pianoTranscription||null,source:v.source||null,ytId:v.ytId||null,ytStart:v.ytStart||0}); cur.continue(); }
        else res(out);
      };
      rq.onerror=function(){rej(rq.error);};
    });
  });
}
/* 박자 분석 결과만 갱신 (buffer는 그대로 유지) */
function idbSetAnalysis(id, analysis){
  return idbGet(id).then(function(rec){
    if(!rec) return;
    rec.analysis = analysis;
    return idbPut(rec);
  });
}
/* 악보 추출 결과(음표·설정·줄 배치)만 갱신 */
function idbSetTranscription(id, tr){
  return idbGet(id).then(function(rec){
    if(!rec) return;
    rec.transcription = tr;
    return idbPut(rec);
  });
}
function idbSetPianoTranscription(id, tr){
  return idbGet(id).then(function(rec){
    if(!rec) return;
    rec.pianoTranscription = tr;
    return idbPut(rec);
  });
}
function idbDelete(id){
  return idbOpen().then(function(db){
    return new Promise(function(res,rej){
      /* 곡을 지우면 그 곡의 분리 결과도 함께 지운다 */
      var tx=db.transaction([GDB.store, GDB.stemStore],"readwrite");
      tx.objectStore(GDB.store).delete(id);
      tx.objectStore(GDB.stemStore).delete(id);
      tx.oncomplete=function(){res();}; tx.onerror=function(){rej(tx.error);};
    });
  });
}
/* 파트 분리 결과: { id(트랙 id), sr, length, names[], stems:{name:[Int16 L, Int16 R]}, model, backend, createdAt } */
function idbStemReq(mode, fn){
  return idbOpen().then(function(db){
    return new Promise(function(res,rej){
      var tx=db.transaction(GDB.stemStore, mode);
      var rq=fn(tx.objectStore(GDB.stemStore));
      tx.oncomplete=function(){ res(rq && rq.result!==undefined ? rq.result : null); };
      tx.onerror=function(){ rej(tx.error); }; tx.onabort=function(){ rej(tx.error || new Error("abort")); };
    });
  });
}
function idbPutStems(rec){ return idbStemReq("readwrite", function(st){ st.put(rec); return null; }); }
function idbGetStems(id){ return idbStemReq("readonly", function(st){ return st.get(id); }); }
function idbDeleteStems(id){ return idbStemReq("readwrite", function(st){ st.delete(id); return null; }); }
/* 분리 결과가 있는 트랙 id 목록 (가벼운 키 조회) */
function idbStemIds(){ return idbStemReq("readonly", function(st){ return st.getAllKeys(); }).then(function(k){ return k||[]; }); }
/* 트랙 메타(즐겨찾기/태그) + 구간 저장 (localStorage) */
function loadTrackMeta(){ try{var r=localStorage.getItem("gtr_trackmeta");return r?JSON.parse(r):{};}catch(e){return {};} }
function saveTrackMeta(o){ try{localStorage.setItem("gtr_trackmeta",JSON.stringify(o));}catch(e){} }
function loadLoops(){ try{var r=localStorage.getItem("gtr_loops");return r?JSON.parse(r):[];}catch(e){return [];} }
function saveLoops(a){ try{localStorage.setItem("gtr_loops",JSON.stringify(a.slice(0,100)));}catch(e){} }

/* 백킹 커스텀 코드진행 */
function loadBkCustom(){ try{var r=localStorage.getItem("gtr_bk_custom"); return r?JSON.parse(r):[];}catch(e){return [];} }
function saveBkCustom(arr){ try{localStorage.setItem("gtr_bk_custom", JSON.stringify(arr.slice(0,50)));}catch(e){} }

/* 유튜브 연습: 영상 목록 + 구간 저장 */
function loadYtVideos(){ try{var r=localStorage.getItem("gtr_yt_videos"); return r?JSON.parse(r):[];}catch(e){return [];} }
function saveYtVideos(arr){ try{localStorage.setItem("gtr_yt_videos", JSON.stringify(arr.slice(0,100)));}catch(e){} }
function loadYtLoops(){ try{var r=localStorage.getItem("gtr_yt_loops"); return r?JSON.parse(r):[];}catch(e){return [];} }
function saveYtLoops(arr){ try{localStorage.setItem("gtr_yt_loops", JSON.stringify(arr.slice(0,100)));}catch(e){} }

/* 박자 연습 설정(지연 보정·클릭 음량 등) + 타이밍 기록 */
function loadBeatSettings(){ try{var r=localStorage.getItem("gtr_beat_settings"); return r?JSON.parse(r):{};}catch(e){return {};} }
function saveBeatSettings(o){ try{localStorage.setItem("gtr_beat_settings", JSON.stringify(o));}catch(e){} }
function loadTimingHist(){ try{var r=localStorage.getItem("gtr_timing_hist"); return r?JSON.parse(r):[];}catch(e){return [];} }
function saveTimingHist(arr){ try{localStorage.setItem("gtr_timing_hist", JSON.stringify(arr.slice(-200)));}catch(e){} }

export { loadBeatSettings, saveBeatSettings, loadTimingHist, saveTimingHist, idbSetAnalysis };
export { idbPutStems, idbGetStems, idbDeleteStems, idbStemIds, idbSetTranscription, idbSetPianoTranscription };
export { loadJamFavs, saveJamFavs, loadSessions, saveSessions, loadCustomPatterns, saveCustomPatterns, GDB, idbOpen, idbPut, idbGetAll, idbGet, idbGetMeta, idbDelete, loadTrackMeta, saveTrackMeta, loadLoops, saveLoops, loadBkCustom, saveBkCustom, loadYtVideos, saveYtVideos, loadYtLoops, saveYtLoops };
