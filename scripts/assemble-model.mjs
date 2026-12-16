#!/usr/bin/env node
/**
 * Reassemble public/models/yolo11n.onnx from base64 parts committed to the
 * repo (yolo11n.onnx.b64.partNN). The binary model cannot go through the
 * GitHub snapshot push (UTF-8 only), so it travels as text parts and is
 * rebuilt at build time on Render/Vercel/local. No-op if the .onnx file
 * already exists and no parts are present.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'models');
const target = path.join(dir, 'yolo11n.onnx');
const parts = fs.readdirSync(dir).filter((f) => /^yolo11n\.onnx\.b64\.part\d+$/.test(f)).sort();
if (parts.length === 0) {
  if (fs.existsSync(target)) { console.log('model present, no parts to assemble'); process.exit(0); }
  console.error('No model parts and no yolo11n.onnx found'); process.exit(1);
}
const b64 = parts.map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim()).join('');
const buf = Buffer.from(b64, 'base64');
fs.writeFileSync(target, buf);
console.log(`assembled ${target} from ${parts.length} parts (${buf.length} bytes)`);

// Sample junction photos travel the same way (binary cannot go through the
// GitHub snapshot push): public/samples/*.jpg.b64 -> *.jpg
const samplesDir = path.join(dir, '..', 'samples');
if (fs.existsSync(samplesDir)) {
  for (const f of fs.readdirSync(samplesDir).filter((x) => x.endsWith('.jpg.b64'))) {
    const out = path.join(samplesDir, f.slice(0, -4));
    fs.writeFileSync(out, Buffer.from(fs.readFileSync(path.join(samplesDir, f), 'utf8').trim(), 'base64'));
    console.log(`assembled ${out}`);
  }
}
