/* Node 테스트 전용: 브라우저(Vite)에서는 문제없는 CJS 패키지의 이름 있는 가져오기를 Node ESM에서도 되게 한다 */
import { register } from 'node:module';
register('./esm-shims.mjs', import.meta.url);
