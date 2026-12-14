/* 고음질 피아노 분리(선택 기능): BS-RoFormer SW 6파트 분리 모델의 ONNX 변환본.
   - ONNX 변환·WebGPU용 수정: elicwhite/bs-roformer-sw-6stem-onnx (변환 코드 MIT, github.com/elicwhite/bs-roformer-web)
     원 PyTorch 결과와 비교 검증(드럼 상관 0.992)이 변환 저장소에 기록되어 있음.
   - 그 변환의 원본 가중치: jarredou/BS-ROFO-SW-Fixed 재배포본. 처음 학습한 곳·가중치 라이선스는 공개 기록이 없음(불명).
   - 모델 구조: lucidrains/BS-RoFormer (MIT), 학습 코드: ZFTurbo/Music-Source-Separation-Training (MIT).
   입력 spec_real/spec_imag [1,2,1025,345] (44.1kHz 스테레오 4초의 STFT), 출력 out_spec_real/out_spec_imag [1,6,2,1025,345].
   파트 순서: bass, drums, other, vocals, guitar, piano. */
var ROFORMER_MODEL = { id: 'bs-roformer-sw-6stem-fp16', size: 353e6,
  url: 'https://huggingface.co/elicwhite/bs-roformer-sw-6stem-onnx/resolve/main/bs_roformer_sw_6stem_fp16.onnx' };
var ROFORMER_STEMS = ['bass', 'drums', 'other', 'vocals', 'guitar', 'piano'];
var CHUNK = 176400, SR = 44100;
export { ROFORMER_MODEL, ROFORMER_STEMS, CHUNK, SR };
