# Guitar Practice Tracker (Vite + React)

기타 연습 종합 웹앱. 스케일/포지션, 백킹(코드진행 커스텀 에디터·코드별 지판),
솔로, 코드, 리듬, 플레이어(구간반복) 제공. 모듈화된 소스 구조.

## 개발
```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # dist/ 정적 빌드
```

## 배포 (Vercel)
`vercel.json`이 Vite 빌드(`npm run build` → `dist/`)를 지정합니다.
GitHub 푸시 시 Vercel이 자동 빌드/배포합니다.

## 구조
`src/lib` 공유코어 · `src/hooks` · `src/data` · `src/features/{scales,backing,solo,chords,rhythm,player}` · `src/ui`

## 플레이어: 곡 박자 분석 · 속도 연습 · 타이밍 채점
- **곡 추가 시 자동 분석** (`src/lib/beatAnalysis.js`, 워커에서 실행): 스펙트럼 플럭스 온셋 →
  자기상관 템포 → 동적계획법 비트 추적(템포가 흔들리는 라이브 녹음도 추종) → 1박·세는 단위(4/8/16분)·셔플 추정.
  결과는 IndexedDB 트랙 레코드(`analysis`)에 저장. 틀리면 BPM ×2/÷2, 1박 이동, 3/4·4/4로 보정.
- **곡 박자 클릭**: 분석된 박 격자에 맞춰 오디오 클럭으로 클릭 예약 → 배속(음정 유지)을 바꿔도 곡과 함께 감.
  '곡 소리 끄기'로 클릭만 들으며 연습 가능. 싱크 보정 슬라이더로 기기별 출력 지연 차이 조정.
- **속도 트레이너**: 시작%→목표%, N마디(또는 구간반복 N회)마다 올림%.
- **타이밍 채점(마이크)**: AudioWorklet 온셋 검출(`src/lib/onsetDetector.js`) → 지연 보정 → 가장 가까운 박/분할과의
  차이(ms). 평균(빠름/늦음), 편차, ±25ms 비율, 박별 평균, 속도별 기록 저장(localStorage `gtr_timing_hist`).
  처음 한 번 '지연 측정'으로 기기 지연을 보정. 이어폰 사용 권장.
- 테스트: `npm test` (합성 음원으로 템포·박 위치·셔플·16분·마이크 검출 검증)

## 플레이어: 파트 분리 · 악보/타브 추출 (초안)
- **파트 분리** (`src/lib/stems/`): Meta의 htdemucs_6s(MIT)를 ONNX로 바꾼 모델을 onnxruntime-web으로 **브라우저 안에서** 실행.
  드럼·베이스·기타·피아노·보컬·그 외 6개 파트. WebGPU가 되면 GPU용 모델(약 285MB), 아니면 CPU(WASM)용 fp16 가중치 모델(약 136MB)을
  Hugging Face에서 처음 한 번 내려받아 Cache Storage에 보관. 7.8초 구간·25% 겹침·선형 크로스페이드로 합산 후 22.05kHz 스테레오 Int16으로
  IndexedDB `stems` 저장소에 저장(4분 곡 약 130MB) → 다시 분리하지 않음. 작업은 워커에서, 진행률·취소·휴대폰 경고 제공.
- **파트 믹서**: 원곡 / 기타만 / 기타 빼고 / 보컬 빼고 / 드럼+베이스 + 파트별 켜기·이것만·음량. 고른 믹스를 WAV로 섞어 기존 `<audio>`에 넣으므로
  배속(음정 유지)·구간반복·박자 클릭·타이밍 채점이 그대로 동작.
- **악보·타브 추출** (`src/lib/transcribe/`): 분리한 기타 파트(없으면 원곡)를 Spotify Basic Pitch(Apache-2.0, tf.js, 모델 `public/models/basic-pitch`)로
  음표화 → 박자 분석의 박 격자에 맞춰 16분(셔플은 8분) 단위로 정리 → VexFlow로 오선보(기타 8vb)+타브. 줄·프렛은 비터비 탐색으로 추정,
  타브 숫자를 누르면 다른 줄로 변경. 민감도·작은 소리 무시·단음/화음 모드, MIDI 저장, 타브 텍스트 복사. 결과는 트랙 레코드(`transcription`)에 저장.
- 테스트: 가짜 6파트 ONNX 모델(`tests/fixtures`)로 분할·합산·다운샘플·믹스 검증, 실제 Basic Pitch 모델로 합성 기타 리프 검출·박 격자·타브 검증,
  jsdom으로 악보 그리기 연기 테스트.

## 플레이어: 피아노 채보 (초안)
- **피아노 채보** (`src/lib/piano/`): ByteDance/Kong 피아노 채보 모델(CRNN, MIT)의 ONNX 변환본(약 154MB)을 브라우저에서 실행,
  후처리는 piano_transcription_inference(MIT)를 옮김. 박 격자에 맞춰 양손 큰보표, MusicXML·MIDI 저장.
  소리: 원곡 그대로 / 분리한 피아노 파트 / 피아노+그 외+기타(재즈 트리오용).
- **고음질 피아노 분리(선택 기능, 기본 꺼짐)** (`src/lib/piano/roformer/`): BS-RoFormer SW 6파트 분리 모델의 ONNX 변환본
  `elicwhite/bs-roformer-sw-6stem-onnx` (fp16 가중치, 약 353MB, WebGPU 전용)으로 원곡에서 피아노만 떼어 낸 뒤 채보.
  - 가중치 계보: 처음 학습한 곳·데이터·라이선스는 공개 기록이 없음 → `jarredou/BS-ROFO-SW-Fixed`가 재배포 →
    elicwhite가 ONNX로 변환·WebGPU용 수정(MIT, 원 PyTorch와 비교 검증). 모델 구조 lucidrains/BS-RoFormer(MIT),
    학습 코드 ZFTurbo/Music-Source-Separation-Training(MIT).
  - STFT/iSTFT·4초 조각 25% 겹침 잇기는 github.com/elicwhite/bs-roformer-web (MIT, Copyright (c) 2026 Eli White)을 바탕으로 함.
- 테스트: 후처리를 원 파이썬 구현 결과와 대조, STFT를 torch.stft 정의(반사 패딩·주기형 hann)와 대조, iSTFT 되돌리기,
  조각 잇기(통과 마스크로 원 소리 복원), 가짜 ONNX 모델로 화면 흐름 확인.
