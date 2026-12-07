// 用 Azure 语音合成生成所有朗读：voice/zh/<vhash(句子)>.mp3
// 句子来自 index.html 里 LEVELS-BEGIN … LEVELS-END 之间的 allLines()。
// 用法：node tools/make-voice.mjs            只生成缺少的
//       node tools/make-voice.mjs --force    全部重新生成（换了声音或语气时）
//       node tools/make-voice.mjs --clean    顺便删掉已经没人用的旧文件
//       node tools/make-voice.mjs --list     只列出句子，不调用 Azure
// 密钥文件不上传：%USERPROFILE%\.secrets\azure-key.txt，第 1 行密钥，第 2 行区域（如 eastasia）。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const VOICE = { name: 'zh-CN-XiaoxiaoNeural', style: 'affectionate', degree: '1.4', rate: '-6%', pitch: '+4%' };

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const m = html.match(/\/\/ LEVELS-BEGIN[^\n]*\n([\s\S]*?)\/\/ LEVELS-END/);
if (!m) throw new Error('LEVELS-BEGIN / LEVELS-END not found in index.html');
const { allLines, vhash } = new Function(m[1] + '\nreturn { allLines, vhash };')();
const lines = allLines();
const args = new Set(process.argv.slice(2));

if (args.has('--list')) { lines.forEach(t => console.log(vhash(t), t)); process.exit(0); }

const keyFile = process.env.AZURE_KEY_FILE || path.join(os.homedir(), '.secrets', 'azure-key.txt');
const [key, region] = fs.readFileSync(keyFile, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
const url = `https://${region.toLowerCase().replace(/\s+/g, '')}.tts.speech.microsoft.com/cognitiveservices/v1`;
const outDir = path.join(root, 'voice', 'zh');
fs.mkdirSync(outDir, { recursive: true });

// 朗读前整理文字：去掉表情和书名号，破折号、省略号换成停顿
const clean = t => t.replace(/[「」]/g, '').replace(/——|—|……|…/g, '，').replace(/[\u{1F300}-\u{1FAFF}☀-➿️]/gu, '').trim();
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ssml = t => `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='zh-CN'>` +
  `<voice name='${VOICE.name}'><mstts:express-as style='${VOICE.style}' styledegree='${VOICE.degree}'>` +
  `<prosody rate='${VOICE.rate}' pitch='${VOICE.pitch}'>${esc(clean(t))}</prosody></mstts:express-as></voice></speak>`;

let made = 0, failed = 0;
for (const t of lines) {
  const file = path.join(outDir, vhash(t) + '.mp3');
  if (fs.existsSync(file) && !args.has('--force')) continue;
  let ok = false;
  for (let tryN = 1; tryN <= 6 && !ok; tryN++) {
    try {
      const r = await fetch(url, { method: 'POST', body: ssml(t), headers: {
        'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'little-painter' } });
      if (r.ok) { fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); ok = true; made++; console.log('  ' + path.basename(file), t); }
      else if (r.status === 429 || r.status >= 500) await new Promise(s => setTimeout(s, 4000 * tryN));
      else { console.log(`  failed (${r.status}):`, t); break; }
    } catch (e) { await new Promise(s => setTimeout(s, 4000 * tryN)); }
  }
  if (!ok) failed++;
}
if (args.has('--clean')) {
  const keep = new Set(lines.map(t => vhash(t) + '.mp3'));
  for (const f of fs.readdirSync(outDir)) if (f.endsWith('.mp3') && !keep.has(f)) { fs.unlinkSync(path.join(outDir, f)); console.log('  removed', f); }
}
// 离线缓存清单：sw.js 和页面按它把所有语音存进缓存
const files = lines.map(vhash).filter(h => fs.existsSync(path.join(outDir, h + '.mp3')));
fs.writeFileSync(path.join(outDir, 'list.json'), JSON.stringify({ files }) + '\n');
console.log(`Done: ${lines.length} lines, ${made} new clip(s), ${failed} failed.`);
