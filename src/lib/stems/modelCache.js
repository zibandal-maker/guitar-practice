/* 대용량 모델 파일: 처음 한 번 내려받아 Cache Storage에 보관 (메인/워커 공용).
   모델 출처: htdemucs_6s (Meta, MIT) ONNX 변환본 — Hugging Face 공개 저장소.
   - webgpu: WebGPU에서 실패하던 노드 하나를 상수로 접은 변환본 (kramp/htdemucs-6s-webgpu-onnx)
   - wasm:  가중치만 fp16으로 줄인 변환본 (StemSplitio/htdemucs-6s-onnx) */
var CACHE_NAME = 'gtr-models-v1';
var MODELS = {
  webgpu: { id: 'htdemucs_6s-webgpu', size: 285e6,
    url: 'https://huggingface.co/kramp/htdemucs-6s-webgpu-onnx/resolve/main/htdemucs_6s.onnx' },
  wasm:   { id: 'htdemucs_6s-fp16w', size: 136e6,
    url: 'https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/main/htdemucs_6s_fp16weights.onnx' }
};

function cacheKey(model){ return 'https://models.local/' + model.id + '.onnx'; }

async function cachedModelInfo(){
  var out = {};
  if(typeof caches === 'undefined') return out;
  try{
    var c = await caches.open(CACHE_NAME);
    for(var k in MODELS){ out[k] = !!(await c.match(cacheKey(MODELS[k]))); }
  }catch(e){}
  return out;
}

/* 내려받기(진행률 콜백) → Cache Storage 저장 → ArrayBuffer */
async function fetchModelCached(model, onProgress){
  var c = null;
  if(typeof caches !== 'undefined'){
    try{
      c = await caches.open(CACHE_NAME);
      var hit = await c.match(cacheKey(model));
      if(hit){ var ab = await hit.arrayBuffer(); if(ab.byteLength > 1e6) return ab; }
    }catch(e){ c = null; }
  }
  var res = await fetch(model.url, { mode: 'cors' });
  if(!res.ok) throw new Error('모델 다운로드 실패 (' + res.status + ')');
  var total = +res.headers.get('content-length') || model.size;
  var reader = res.body.getReader(), parts = [], got = 0, lastT = 0;
  for(;;){
    var r = await reader.read();
    if(r.done) break;
    parts.push(r.value); got += r.value.length;
    var now = Date.now();
    if(onProgress && now - lastT > 250){ lastT = now; onProgress(got, total); }
  }
  if(onProgress) onProgress(got, total);
  var buf = new Uint8Array(got), off = 0;
  for(var i=0; i<parts.length; i++){ buf.set(parts[i], off); off += parts[i].length; }
  parts = null;
  if(c){
    try{ await c.put(cacheKey(model), new Response(buf, { headers: { 'content-type': 'application/octet-stream' } })); }
    catch(e){ /* 저장 공간 부족 등: 이번에만 쓰고 넘어감 */ }
  }
  return buf.buffer;
}

async function deleteCachedModels(){
  if(typeof caches === 'undefined') return;
  try{ await caches.delete(CACHE_NAME); }catch(e){}
}

export { MODELS, CACHE_NAME, cachedModelInfo, fetchModelCached, deleteCachedModels };
