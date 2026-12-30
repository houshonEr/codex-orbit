// A self-contained, script-free comparison. The export receives only the
// two PNGs already checked by the album builder and optional numeric labels.
import { maxPngBytes, type AlbumPage } from './albumPage'

const prefix = 'data:image/png;base64,'
const natural = (n: number) => Number.isSafeInteger(n) && n > 0
const invalid = '快照不可用，请重新核对。'
const over = '两张图片合计超过 24 MiB，请选择更小的快照。'

function checked(p: AlbumPage, remaining: number) {
  if (!p) throw Error(invalid)
  const { data, width, height, version, turn } = p
  if (
    ![width, height, version, turn].every(natural) ||
    width * height > 28_000_000 ||
    typeof data !== 'string' ||
    !data.startsWith(prefix + 'iVBORw0KGgo')
  )
    throw Error(invalid)
  const n = data.length - prefix.length
  const size = (n / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
  if (n % 4 || size < 57) throw Error(invalid)
  if (size > remaining) throw Error(over)
  if (!/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data)) throw Error(invalid)
  // Use the PNG's own dimensions as a final guard before allowing overlays.
  const header = atob(data.slice(prefix.length, prefix.length + 32))
  const word = (i: number) =>
    header.charCodeAt(i) * 2 ** 24 +
    header.charCodeAt(i + 1) * 2 ** 16 +
    header.charCodeAt(i + 2) * 256 +
    header.charCodeAt(i + 3)
  if (word(8) !== 13 || header.slice(12, 16) !== 'IHDR' || word(16) !== width || word(20) !== height)
    throw Error(invalid)
  return { data, width, height, version, turn, size }
}

const views = [
  ['side', '并排'],
  ['only-a', '只看 A'],
  ['only-b', '只看 B'],
]
const cuts = [25, 50, 75].map((n) => ['split-' + n, n + '%'])

function selector(options: string[][], state: string) {
  return options.map(([id]) => '#' + id + ':' + state + ' ~ .tools label[for="' + id + '"]').join(',')
}

function css(options: string[][], align: boolean) {
  const split = (target: string) => cuts.map(([id]) => '#' + id + ':checked ~ .stage ' + target).join(',')
  return `
:root{color-scheme:light dark;--paper:#f3efdf;--panel:#fffdf6;--ink:#233c35;--pine:#17574b;--muted:#566960;--copper:#9d4823;--line:#d9d5c3;--soft:#e4efe5;--mat:#e9e7da;--sand:#f8e7d9}
*{box-sizing:border-box}
body{--limit:66vh;margin:0;background:var(--paper);color:var(--ink);font:15px/1.6 "Segoe UI","Microsoft YaHei",system-ui,sans-serif}
.wrap,main,footer{width:min(1300px,94%);margin:auto}
header{background:var(--panel);border-bottom:1px solid var(--line)}
.wrap,.brand,.tools,.group,label,figcaption,footer,.local{display:flex;align-items:center}
.wrap,.tools,footer{justify-content:space-between;gap:12px}
.wrap{padding:16px 0}
.brand{color:var(--pine);font-weight:650;gap:11px}
.brand i{width:20px;height:20px;border:2px solid currentColor;border-radius:50%;position:relative;margin-left:4px}
.brand i:after{content:"";position:absolute;inset:4px -7px;border:1px solid var(--copper);border-radius:50%;transform:rotate(-32deg)}
h1{margin:0 0 0 4px;border-left:1px solid var(--line);padding-left:16px;font-size:18px;font-weight:650;color:var(--ink);letter-spacing:.04em}
.local{color:var(--pine);gap:7px;font-size:13px}
.local:before{content:"";width:6px;height:6px;background:var(--pine);border-radius:50%;box-shadow:0 0 0 4px var(--soft);margin-right:3px}
main{margin-top:clamp(14px,2.5vw,30px)}
fieldset{position:relative;background:var(--panel);border:1px solid var(--line);border-radius:18px;box-shadow:0 5px 26px #41392909;min-width:0;margin:0;padding:clamp(12px,1.55vw,22px)}
input,legend{position:absolute;left:0;top:0;height:1px;width:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;margin:0;padding:0}
.tools{flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:16px}
.group{gap:4px}
.group span{font-size:13px;color:var(--muted);margin-right:8px}
label{cursor:pointer;touch-action:manipulation;user-select:none;justify-content:center;min-width:68px;min-height:44px;padding:0 16px;color:var(--pine);font-size:14px;font-weight:600;border:1px solid var(--line);border-radius:10px}
label:hover{background:var(--soft)}
${selector(options, 'checked')}{color:var(--panel);background:var(--pine);border-color:var(--pine)}
${selector(options, 'focus')}{outline:2px solid var(--copper);outline-offset:2px}
.note{font-size:13px;color:var(--muted);margin:0}
.stage{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:clamp(8px,1.3vw,18px)}
figure{display:contents;margin:0}
figcaption{padding:14px 2px;gap:10px;flex-wrap:wrap;min-width:0;overflow-wrap:anywhere}
figcaption strong{display:grid;place-items:center;border-radius:8px;width:30px;height:30px;color:var(--pine);background:var(--soft);font:700 16px/1 ui-monospace,Consolas,monospace}
.b strong{color:var(--copper);background:var(--sand)}
figcaption b{font-weight:600;font-size:14px}
figcaption small{font:13px ui-monospace,Consolas,monospace;color:var(--muted)}
.a figcaption{grid-area:1/1}.b figcaption{grid-area:1/2}
.a .frame{grid-area:2/1}.b .frame{grid-area:2/2}
.frame{min-width:0;position:relative;display:grid;grid-template-columns:minmax(0,1fr);place-items:center;background:var(--mat)}
img{display:block;width:100%;height:auto;max-height:var(--limit);object-fit:contain}
footer{font-size:13px;color:var(--muted);padding:14px 1px 22px}
.touch{display:none}
@media screen{
 #only-a:checked ~ .stage .b,#only-b:checked ~ .stage .a{display:none}
 #only-a:checked ~ .stage,#only-b:checked ~ .stage{grid-template-columns:minmax(0,1fr)}
 #only-b:checked ~ .stage .b figcaption{grid-area:1/1}
 #only-b:checked ~ .stage .b .frame{grid-area:2/1}
 ${
   align
     ? `
 #split-25:checked ~ .stage{--cut:25%}
 #split-50:checked ~ .stage{--cut:50%}
 #split-75:checked ~ .stage{--cut:75%}
 ${split('.frame')}{grid-area:2/1/3/3;width:min(100%,calc(var(--limit) * var(--w) / var(--h)));justify-self:center}
 ${split('img')}{max-height:none}
 ${split('.a .frame')}{clip-path:inset(0 calc(100% - var(--cut)) 0 0)}
 ${split('.b .frame')}{clip-path:inset(0 0 0 var(--cut))}
 ${split('.b .frame:after')}{content:"";position:absolute;inset:0 auto 0 var(--cut);width:2px;background:white;box-shadow:1px 0 2px #17292399}
 `
     : ''
 }
}
@media(max-width:720px){
 .wrap{padding:12px 0}
 .brand{gap:8px;font-size:14px}
 h1{font-size:16px;padding-left:11px;margin-left:3px}
 .local{font-size:12px}
 fieldset{border-radius:14px;padding:10px}
 .tools{gap:8px;padding-bottom:11px}
 .group{width:100%;display:grid;grid-template-columns:42px repeat(3,minmax(0,1fr));gap:6px}
 .group span{font-size:12px;margin:0}
 label{min-width:0;padding:0 3px;font-size:13px}
 figcaption{padding:10px 0;gap:5px 7px}
 figcaption strong{width:25px;height:25px;font-size:14px}
 figcaption b,figcaption small,.note,footer{font-size:12px}
 figcaption b{max-width:100%}
 .keys{display:none}
 .touch{display:inline}
 footer{flex-wrap:wrap;gap:5px}
}
@media screen and (max-height:450px) and (min-width:515px){
 body{--limit:max(136px,calc(100vh - 158px))}
 .wrap{padding:4px 0}
 main{margin-top:5px}
 fieldset{padding:8px}
 .tools{padding-bottom:6px}
 .group{display:flex;width:auto;gap:6px}
 .group span{margin:0}
 label{min-width:58px;font-size:13px;padding:0 6px}
 figcaption{padding:6px 0}
}
@media screen and (prefers-color-scheme:dark){
 :root{--paper:#101d1a;--panel:#192b27;--ink:#f4efe2;--pine:#a0deca;--muted:#bdcfc6;--copper:#f4b38d;--line:#40544b;--soft:#25463d;--mat:#0a1513;--sand:#49362d}
}
@media print{
 :root{color-scheme:light}
 body,fieldset,main,.stage,figure,.frame{display:block;background:white;border:0;box-shadow:none;margin:0;padding:0;width:100%;border-radius:0}
 header,footer,legend,input,.tools{display:none}
 figure{break-inside:avoid}
 figure+figure{break-before:page}
 figcaption{justify-content:center}
 img{height:auto;max-height:78vh;width:auto;max-width:100%;margin:auto}
}`
}

export function pairFile(pages: AlbumPage[], labels: boolean): Blob {
  if (!Array.isArray(pages) || pages.length !== 2 || typeof labels !== 'boolean')
    throw Error('请先核对两张成果快照。')
  const a = checked(pages[0], maxPngBytes)
  const b = checked(pages[1], maxPngBytes - a.size)
  const align = a.width * b.height === b.width * a.height
  const options = align ? [...views, ...cuts] : views
  function controls(list: string[][]) {
    return list.map(([id, text]) => `<label for="${id}">${text}</label>`).join('')
  }
  const parts: BlobPart[] = [
    `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>星轨 · 离线对比</title>
<style>${css(options, align)}</style>
</head>
<body>
<header><div class="wrap"><div class="brand"><i aria-hidden="true"></i>星轨<h1>离线对比</h1></div><span class="local">无需联网</span></div></header>
<main><fieldset><legend>对比方式</legend>
${options.map(([id], i) => `<input type="radio" name="mode" autocomplete="off" id="${id}"${i === 0 ? ' checked' : ''}>`).join('')}
<div class="tools">
<div class="group"><span>查看</span>${controls(views)}</div>
${align ? `<div class="group"><span>分界</span>${controls(cuts)}</div>` : '<p class="note">图片宽高比不同，可并排或单独查看。</p>'}
</div>
<div class="stage" style="--w:${a.width};--h:${a.height}">`,
  ]
  for (const [i, p] of [a, b].entries()) {
    const side = i ? 'B' : 'A'
    const note = labels ? `<b>V${p.version} · 第 ${p.turn} 轮</b>` : ''
    parts.push(
      `<figure class="${side.toLowerCase()}"><figcaption><strong>${side}</strong>${note}<small>${p.width} × ${p.height}</small></figcaption><div class="frame"><img alt="快照 ${side}" width="${p.width}" height="${p.height}" decoding="async" src="`,
      p.data,
      '"></div></figure>',
    )
  }
  parts.push(
    '</div></fieldset></main><footer><span class="keys">选中查看方式后，可用方向键切换。</span><span class="touch">可双指放大查看细节。</span><span>打印时每张图单独一页</span></footer></body></html>',
  )
  return new Blob(parts, { type: 'text/html;charset=utf-8' })
}
