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
