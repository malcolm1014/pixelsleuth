// Joins src/ and data/ into one self-contained index.html, plus dist/core.cjs for the command line and tests.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
const at = p => new URL(p, import.meta.url), text = p => readFileSync(at(p), 'utf8');
const magic = Object.fromEntries(readdirSync(at('data/')).sort().map(f => [f, text('data/' + f)]));
const core = 'const XR = {};\nXR.MAGIC = ' + JSON.stringify(magic).replace(/</g, '\\u003c') + ';\n' +
  readdirSync(at('src/')).filter(f => /^\d\d-.*\.js$/.test(f)).sort().map(f => text('src/' + f)).join('\n');
const out = process.argv[2] ? process.argv[2].replace(/\/?$/, '/') : at('dist/').pathname;
mkdirSync(out, { recursive: true });
writeFileSync(out + 'core.cjs', core + '\nmodule.exports = XR;\n');
if (/<\/script/i.test(core)) throw Error('core contains a closing script tag');
try {
  const page = text('src/page.html').replace('/*STYLE*/', () => text('src/style.css')).replace('/*CORE*/', () => core).replace('/*APP*/', () => text('src/app.js'));
  writeFileSync(process.argv[2] ? out + 'index.html' : at('index.html').pathname, page);
} catch (e) { if (e.code !== 'ENOENT') throw e; console.log('core only'); }
