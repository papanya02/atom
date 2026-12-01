/** Translates an Arduino-style sketch (C-like subset) or plain JavaScript into async JavaScript. */
const NON_CODE = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g;
const TYPES = '(?:int|long|short|float|double|bool|boolean|byte|char|word|uint8_t|uint16_t|uint32_t|uint64_t|int8_t|int16_t|int32_t|int64_t|size_t|String)';
const QUAL = '(?:(?:const|static|volatile|unsigned|signed)\\s+)*';

export interface Translated { js: string; error?: string }

export function translateSketch(source: string): Translated {
  const hidden: string[] = [];
  let code = source.replace(NON_CODE, (m) => `\u0001${hidden.push(m) - 1}\u0001`);
  if (/^\s*#define\s+\w+\s*\(/m.test(code)) return { js: '', error: 'Function-like #define macros are not supported. Use a normal function.' };
  code = code.replace(/^\s*#include[^\n]*$/gm, '').replace(/^\s*#define\s+(\w+)[ \t]+([^\n]*)$/gm, 'const $1 = $2;');

  const funcs = new Set<string>();
  const sig = new RegExp(`^[ \\t]*(?:static\\s+)?${QUAL}(?:void|${TYPES})(?:\\s+long)?\\s+(\\w+)\\s*\\(([^)]*)\\)\\s*\\{`, 'gm');
  code = code.replace(sig, (_m, name: string, params: string) => {
    funcs.add(name);
    const names = params.split(',').map((p) => p.trim()).filter((p) => p && p !== 'void').map((p) => (p.match(/(\w+)\s*(?:\[\s*\])?\s*$/)?.[1] ?? p));
    return `async function ${name}(${names.join(', ')}) {`;
  });
  code = code.replace(/\bServo\s+(\w+)\s*;/g, 'const $1 = new Servo();');
  // arrays: int a[] = {1,2};  int a[5];
  code = code.replace(new RegExp(`\\b${QUAL}${TYPES}(?:\\s+long)?\\s+(\\w+)\\s*\\[[^\\]]*\\]\\s*=\\s*\\{([^}]*)\\}`, 'g'), 'let $1 = [$2]');
  code = code.replace(new RegExp(`\\b${QUAL}${TYPES}(?:\\s+long)?\\s+(\\w+)\\s*\\[\\s*(\\w+)\\s*\\]\\s*;`, 'g'), 'let $1 = new Array($2).fill(0);');
  code = code.replace(new RegExp(`\\b${QUAL}${TYPES}(?:\\s+long)?\\s+(?=\\*?\\w)`, 'g'), 'let ');
  code = code.replace(/\blet\s+\*/g, 'let ');
  const awaited = ['delay', 'delayMicroseconds', ...funcs].join('|');
  code = code.replace(new RegExp(`(?<!function\\s+)(?<![\\w.$])(${awaited})\\s*\\(`, 'g'), 'await $1(');
  code = code.replace(/\u0001(\d+)\u0001/g, (_m, i) => hidden[+i]);
  return { js: code };
}
