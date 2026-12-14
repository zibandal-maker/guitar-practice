/* 피아노 채보 모델: ByteDance "High-resolution Piano Transcription with Pedals" (Kong 외 2020)
   ONNX 변환본 (Hugging Face stelee/piano-transcription-onnx, MIT). MAESTRO(독주 피아노)로 학습,
   논문 기준 음 정확도(F1) 약 96.7%. 입력: 16kHz 모노 10초 / 출력: 100프레임/초 × 88건반. */
var PIANO_MODEL = { id: 'piano_crnn-bytedance', size: 154e6,
  url: 'https://huggingface.co/stelee/piano-transcription-onnx/resolve/main/piano_crnn.onnx' };
export { PIANO_MODEL };
