// Avoid generic HTML formatting: it can wrap a quoted WXML expression mid-string.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
function visit(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { visit(path); continue; }
    if (!path.endsWith('.wxml')) continue;
    const source = readFileSync(path, 'utf8').replace(/{{([\s\S]*?)}}/g, (_, expression) => '{{' + expression.replace(/\s+/g, ' ').trim() + '}}');
    const tokens = []; let index = 0;
    while (index < source.length) {
      const start = index;
      if (source[index] === '<') {
        let quote = '';
        for (index++; index < source.length; index++) {
          const char = source[index];
          if (quote) { if (char === quote) quote = ''; }
          else if (char === '"' || char === "'") quote = char;
          else if (char === '>') { index++; break; }
        }
      } else { while (index < source.length && source[index] !== '<') index++; }
      const token = source.slice(start, index).trim(); if (token) tokens.push(token);
    }
    let indent = 0; const lines = [];
    for (let token of tokens) {
      if (token.startsWith('</')) indent = Math.max(0, indent - 1);
      // Collapse formatting whitespace in the tag, preserving expression spaces.
      if (token.startsWith('<')) token = token.replace(/\n\s*/g, ' ');
      lines.push('  '.repeat(indent) + token);
      if (/^<[A-Za-z]/.test(token) && !/\/\s*>$/.test(token)) indent++;
    }
    writeFileSync(path, lines.join('\n') + '\n');
  }
}
visit('miniprogram');
