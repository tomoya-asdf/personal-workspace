import {build} from 'esbuild';
import {rm} from 'node:fs/promises';
await rm('public/assets/vendor',{recursive:true,force:true});
await build({entryPoints:['vendor/editor.mjs'],bundle:true,format:'esm',target:'es2022',outdir:'public/assets/vendor',entryNames:'editor',assetNames:'[name]-[hash]',loader:{'.woff':'file','.woff2':'file','.ttf':'file','.png':'file','.gif':'file','.svg':'file'},minify:true,legalComments:'linked'});
