import { build } from 'vite'
await build({configFile:false,publicDir:false,build:{
  target:'node22', outDir:'cli/generated', minify:false,
  lib:{entry:'cli/engine.ts', formats:['es'], fileName:()=> 'engine.mjs'},
}})
