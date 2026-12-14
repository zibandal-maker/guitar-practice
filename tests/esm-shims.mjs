export async function resolve(spec, ctx, next){
  if(spec === '@tonejs/midi') return { url: 'shim:tonejs-midi', shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next){
  if(url === 'shim:tonejs-midi'){
    return { format: 'module', shortCircuit: true,
      source: "import { createRequire } from 'node:module'; const r = createRequire(" + JSON.stringify(new URL('../package.json', import.meta.url).href) + "); const m = r('@tonejs/midi'); export const Midi = m.Midi; export const Header = m.Header; export const Track = m.Track; export default m;" };
  }
  return next(url, ctx);
}
