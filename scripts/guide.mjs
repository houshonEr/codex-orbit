// The same user guide ships on GitHub and in the portable ZIP. No network or JS at reading time.
import { readFileSync, writeFileSync } from 'node:fs'
import { createElement as el } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import sharp from 'sharp'

const read = (file) => readFileSync(new URL('../' + file, import.meta.url))
const { version } = JSON.parse(read('package.json'))
const repo = 'https://github.com/houshonEr/codex-orbit'
const docs = repo + '/blob/v' + version + '/docs/'
const images = new Set(
  [
    'setup',
    'maintenance',
    'backup',
    'restore',
    'account',
    'approval',
    'login',
    'overview',
    'timeline',
    'compare',
    'phone',
    'updates',
    'reply',
    'archive',
    'storage',
    'slider',
    'album',
    'versions',
    'mobile-compare',
    'projects',
    'profile',
    'mobile-projects',
    'mobile-night',
    'mobile-evolution',
    'files',
    'recap',
    'report',
    'milestones',
    'assistant',
    'mobile-assistant',
    'issues',
    'mobile-issues',
    'stage-report',
    'relay',
    'relay-enable',
    'mobile-relay',
    'mobile-preview',
    'mobile-answer',
    'mobile-result',
    'home110',
    'mobile-home110',
    'layout110',
    'signals110',
    'desk110',
    'mobile-desk110',
    'gallery110',
    'blend110',
    'mobile-gallery110',
    'access110',
    'markup110',
    'collab110',
    'mobile-collab110',
    'home120',
    'mobile-home120',
    'control120',
    'grant120',
    'compose120',
    'review120',
    'mobile-control120',
    'approve120',
    'queue120',
    'autowide180',
    'autosave180',
    'autowatch180',
    'autochoose180',
    'autoready180',
    'autopause180',
    'pickwide190',
    'picklist190',
    'pickconfirm190',
    'pickroute190',
    'pickready190',
    'pickother190',
    'hubwide200',
    'hubtasks200',
    'hubfilter200',
    'hubselect200',
    'hubresume200',
    'hubgrant200',
    'inboxwide210',
    'inboxphone210',
    'inboxreview210',
    'inboxinput210',
    'inboxstale210',
    'inboxjoin210',
    'receiptwide220',
    'receiptphone220',
    'receiptconfirm220',
    'receiptunknown220',
    'receiptoffline220',
    'receiptrecheck220',
    'policywide230',
    'policyphone230',
    'policyrenew230',
    'policyreduce230',
    'policyrevoke230',
    'policyresult230',
    'deadlinewide240',
    'deadlinephone240',
    'deadlinequestion240',
    'deadlineanswer240',
    'deadlineexpired240',
    'deadlinehome240',
    'readywide250',
    'readyphone250',
    'readysetup250',
    'readylock250',
    'readyfix250',
    'readyoffline250',
    'pinwide260',
    'pinphone260',
    'pinfilter260',
    'pinlimit260',
    'pinconfirm260',
    'pinstale260',
    'peekwide260',
    'peekphone260',
    'peekstep260',
    'peeknight260',
    'peekexpired260',
    'keepwide270',
    'keepmobile270',
    'keepconfirm270',
    'keepreturn270',
    'keepcontrol270',
    'keepcheck270',
    'workwide280',
    'workphone280',
    'workentry280',
    'workqueue280',
    'workoffline280',
    'workinbox280',
    'jumpwide290',
    'jumpstart290',
    'jumplist290',
    'jumprecent290',
    'jumppause290',
    'jumpreason290',
    'focuswide300',
    'focusphone300',
    'focusapprove300',
    'focuspaused300',
    'focuscheck300',
    'focusblocked300',
    'startphone300',
    'startwide300',
    'alongwide310',
    'alonggrant310',
    'alongreview310',
    'alongnight310',
    'alongstale310',
    'switchwide320',
    'switchphone320',
    'switchlist320',
    'switchhistory320',
    'switchlandscape320',
    'switchexpired320',
    'switchready330',
    'switchchecking330',
    'switchblocked330',
    'switchunknown330',
    'switchoffline330',
    'switchquick330',
    'awaywide340',
    'awaydelta340',
    'awaydone340',
    'awayphoto340',
    'awayfailed340',
    'awayresult340',
    'learnwide350',
    'learnphone350',
    'learnsearch350',
    'learnlock350',
    'learncheck350',
    'learntrust350',
    'targetdesk360',
    'targetdetail360',
    'targetreview360',
    'targetpaused360',
    'targetblocked360',
    'targetreceipt360',
    'nextwide370',
    'nextphone370',
    'nextquestion370',
    'nextapproval370',
    'nextchanged370',
    'matrixwide380',
    'matrixphone380',
    'matrixchoice380',
    'matrixnight380',
    'matrixdetail380',
    'matrixoffline380',
    'comparewide390',
    'compareentry390',
    'comparemoon390',
    'compareland390',
    'comparetide390',
    'comparecompact390',
    'listwide400',
    'listphone400',
    'listpinned400',
    'listproject400',
    'listfilter400',
    'listnight400',
    'syncslow410',
    'syncrestored410',
    'syncoffline410',
    'syncquick410',
    'syncswitch410',
    'progressentry420',
    'progressphone420',
    'progresscompact420',
    'progressdark420',
    'progressfilter420',
    'progresswide420',
    'pinquick430',
    'pinwide430',
    'pinscope430',
    'pinback430',
    'pinrecent430',
    'pindark430',
    'draftwide440',
    'draftedit440',
    'draftsaved440',
    'draftback440',
    'draftprotect440',
    'draftpreview440',
    'threadwide450',
    'threadphone450',
    'threadnight450',
    'threadreview450',
    'threadblocked450',
    'threadchanged450',
    'expirywide460',
    'expiryphone460',
    'expirychange460',
    'expiryimpact460',
    'expirynight460',
    'baselinelist470',
    'baselineearly470',
    'baselineland470',
    'baselinedesk470',
    'baselinewide470',
    'baselinedark470',
    'originphone480',
    'originwide480',
    'originproof480',
    'originround480',
    'originsame480',
    'originexpired480',
    'pairphone490',
    'pairsave490',
    'pairnight490',
    'pairmissing490',
    'pairrestored490',
    'pairshelf490',
    'rightschange500',
    'rightsland500',
    'rightspause500',
    'rightsreturn500',
    'rightssame500',
    'watchchoose510',
    'watchwaiting510',
    'watchready510',
    'watchfiltered510',
    'watchnight510',
    'returnactive520',
    'returnphone520',
    'returndark520',
    'returnchanged520',
    'helpdesk530',
    'helpwait530',
    'helpdraft530',
    'helpreview530',
    'twinphone540',
    'twinsmall540',
    'twinwide540',
    'twinclear540',
    'runningphone550',
    'runningwide550',
    'runninglist550',
    'runningnight550',
    'runningempty550',
    'recentdesk560',
    'recentnight560',
    'recentphone560',
    'recentturns560',
    'findwide570',
    'findphone570',
    'findsource570',
    'finddark570',
    'findretry570',
    'refinewide580',
    'refinephone580',
    'refinenight580',
    'refineinvalid580',
    'refinematches580',
    'historydesk590',
    'historyphone590',
    'historysmall590',
    'historyfiltered590',
    'versionwide600',
    'versionphone600',
    'versionpick600',
    'versionfound600',
    'versionempty600',
    'turnpairwide610',
    'turnpairphone610',
    'turnpairpicker610',
    'turnpairsearch610',
    'turnpairnight610',
    'fileturndesk620',
    'fileturnfilter620',
    'fileturnphone620',
    'fileturnsmall620',
    'albumwide640',
    'albumphone640',
    'albumreview640',
    'albumdark640',
    'albumready640',
    'albumoffline640',
    'bookgrid630',
    'bookphone630',
    'booknight630',
    'locatephone660',
    'locatefocus660',
    'locatenight660',
    'locatedesk660',
    'zoomwide670',
    'zoomentry670',
    'zoomphone670',
    'zoomdetail670',
    'zoomnight670',
    'identityequal680',
    'identitypaused680',
    'identityphone680',
    'identitywide680',
    'returncontrol690',
    'returngallery690',
    'upgradeactive710',
    'upgradeclear710',
    'upgradenight710',
    'upgradestale710',
    'upgradeunknown710',
    'noticewide720',
    'noticephone720',
    'noticelater720',
    'noticecheck720',
    'devicelist730',
    'devicemissing730',
    'devicenight730',
    'devicereview730',
    'entryhide740',
    'entryshow740',
    'entrycompact740',
    'entrydark740',
    'mobilechatgpt750',
    'mobiledevice750',
    'mobilelan750',
    'mobileunknown750',
    'routewide760',
    'routephone760',
    'routenight760',
    'routeinbox760',
    'routework760',
    'comparetray790',
    'comparereview790',
    'compareready790',
    'comparephone790',
    'comparenight790',
    'pairwide780',
    'paircut780',
    'pairnight780',
    'pairratio780',
    'again810',
    'finished810',
    'returnwide810',
    'held800',
    'retrieve800',
    'searchwide820',
    'searchmobile820',
    'searchland820',
    'heldphone830',
    'heldnight830',
    'heldnarrow830',
    'batchwide850',
    'batchreview850',
    'batchnarrow850',
    'trustphone840',
    'trustnarrow840',
    'trustnight840',
    'scopewide880',
    'scopephone880',
    'scopenight880',
    'attentionwide890',
    'attentionphone890',
    'attentionnight890',
    'ledgerwide900',
    'ledgerphone900',
    'ledgerfocus900',
    'guidewide870',
    'guidephone870',
    'guidelost870',
    'helpwide860',
    'helpphone860',
    'helpnight860',
    'journeywide920',
    'journeyphone920',
    'journeyreturn920',
    'journeynight920',
    'titlewide930',
    'titlephone930',
    'titlenight930',
    'newwide950',
    'newentry950',
    'newphone950',
    'newdark950',
    'newchain950',
    'indexwide980',
    'deskwide980',
    'deskphone980',
    'albumgallery970',
    'albumchoice970',
    'albumorigin970',
    'inboxwide991',
    'inboxphone991',
    'inboxfilter991',
    'reviewphone942',
    'reviewtext942',
    'controlpeer951',
    'lockpeer951',
    'trustpeer951',
    'collabpeer941',
    'relaypeer941',
    'reviewnarrow941',
    'sessionwide971',
    'sessionphone971',
    'sessionnight971',
    'readerwide952',
    'readerphone952',
    'readernight952',
    'taskshow962',
    'taskcompact962',
    'taskhidden962',
    'linkphone972',
    'linkoffline972',
    'linkinvalid972',
    'draftnotice982',
    'draftrestore982',
    'draftdiscard982',
    'backrunning992',
    'backpaused992',
    'checkoffline943',
    'checkstale943',
    'checkclosing943',
    'trustwide170',
    'trustsave170',
    'trustdesk170',
    'trustphone170',
    'trustresume170',
    'trustactive170',
    'reveal170',
    'trustend170',
    'lockgrant160',
    'lockdesk160',
    'lockphone160',
    'locksteer160',
    'lockapproval160',
    'lockrecover160',
    'lockhelp160',
    'minimized150',
    'restore150',
    'locked150',
    'join150',
    'handoff150',
    'background150',
    'desktop140',
    'connect140',
    'permit140',
    'remote140',
    'phone140',
    'steer140',
    'approval140',
    'recover140',
    'live130',
    'terminal130',
    'mobile-live130',
    'steer130',
    'recover130',
    'external130',
  ].map((n) => n + '.webp'),
)
// Reserve image space so bookmarks stay accurate even before long mobile screenshots decode.
const media = new Map()
for (const name of images) {
  const file = read('docs/' + name)
  const { format, width, height, exif, xmp, iptc } = await sharp(file).metadata()
  if (format !== 'webp' || !width || !height || exif || xmp || iptc)
    throw new Error('Expected WebP without private metadata: ' + name)
  media.set(name, { src: 'data:image/webp;base64,' + file.toString('base64'), width, height })
}
const targets = new Set()
const anchors = new Set()
const components = {
  h2: ({ children, ...props }) => {
    if (typeof children !== 'string' || anchors.has(children)) throw new Error('Invalid section heading')
    anchors.add(children)
    return el('h2', { id: children, 'data-section': props['data-section'] }, children)
  },
  a: ({ href, children }) => {
    if (href.startsWith('#')) {
      targets.add(decodeURIComponent(href.slice(1)))
      return el('a', { href }, children)
    }
    if (['privacy.md', 'development.md'].includes(href)) href = docs + href
    if (
      !href.startsWith('https://') &&
      ![
        'http://127.0.0.1:43127/',
        'http://127.0.0.1:43127/#maintenance',
        'http://127.0.0.1:43127/#control',
      ].includes(href)
    )
      throw new Error('Unexpected link')
    return el('a', { href, target: '_blank', rel: 'noreferrer noopener' }, children)
  },
  img: ({ src, alt }) => {
    if (!alt || !images.delete(src)) throw new Error('Unexpected, duplicate or unlabeled guide image: ' + src)
    return el('img', { ...media.get(src), alt, decoding: 'async', loading: 'lazy' })
  },
}
// Preserve each column's meaning when a narrow screen stacks table cells.
function mobileTableHeadings() {
  const text = (node) => node.value ?? node.children?.map(text).join('') ?? ''
  const elements = (node, name) => node?.children?.filter((child) => child.tagName === name) ?? []
  return (root) => {
    // The four task areas at the top share their headings with the GitHub guide.
    const areas = new Set(['连接电脑和手机', '接管任务和处理待办', '核对进度和成果', '维护和升级星轨'])
    const tags = elements(root, 'p').find((p) => text(p).startsWith('连接设备 · 接管任务'))
    if (tags) {
      tags.properties.className = ['guide-areas']
      tags.children = elements(tags, 'a')
    }
    let index = 0
    let inside = false
    for (const item of root.children) {
      if (item.tagName === 'h2') {
        inside = areas.has(text(item))
        if (inside) item.properties['data-section'] = String(++index).padStart(2, '0')
      }
      if (inside && item.tagName === 'ul') {
        item.properties.className = ['guide-topic']
        for (const li of elements(item, 'li')) {
          if (li.children[0]?.tagName !== 'strong') throw new Error('Invalid guide row')
          const links = li.children.splice(1)
          if (links[0]?.type === 'text') links[0].value = links[0].value.trimStart()
          li.children.push({ type: 'element', tagName: 'span', properties: {}, children: links })
        }
      }
    }
    if (!tags || index !== areas.size) throw new Error('Missing guide navigation')
    for (const table of elements(root, 'table')) {
      const row = elements(elements(table, 'thead')[0], 'tr')[0]
      const headings = elements(row, 'th').map((cell) => text(cell).trim())
      if (headings[0] === '我在手机上想做什么') table.properties.className = ['guide-start']
      for (const tr of elements(elements(table, 'tbody')[0], 'tr')) {
        elements(tr, 'td').forEach((cell, index) => {
          if (headings[index]) cell.properties['data-guide-label'] = headings[index]
        })
      }
    }
  }
}

const html = renderToStaticMarkup(
  el(
    Markdown,
    { components, remarkPlugins: [gfm], rehypePlugins: [mobileTableHeadings] },
    read('docs/guide.md').toString('utf8'),
  ),
)
if (images.size) throw new Error('Missing guide images: ' + [...images].join(', '))
for (const id of targets) if (!anchors.has(id)) throw new Error('Unknown guide link: ' + id)
for (const id of anchors) if (!targets.has(id)) throw new Error('Unlinked guide section: ' + id)
const css = `
*{box-sizing:border-box}
body{margin:0;background:#f1eedf;color:#273f39;font:16px/1.85 "Segoe UI","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
main,header,footer{width:min(900px,94%);margin:auto}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:24px 6px;flex-wrap:wrap}
header span{font:600 13px/1.6 ui-monospace,monospace;letter-spacing:.13em}
header a{background:#18574e;border-radius:10px;color:white;text-decoration:none;padding:9px 16px;font-size:14px}
main{border:1px solid #d8d1bc;border-radius:20px;padding:clamp(20px,5vw,56px);background:#fffcf3;box-shadow:0 12px 42px #574c3411}
h1,h2,h3{line-height:1.45;color:#163f38;letter-spacing:.025em}
h1{font-size:clamp(26px,4vw,36px);margin:0 0 8px}
h2{scroll-margin-top:12px;margin:38px 0 13px;border-top:1px solid #ddd5c1;padding-top:27px;font-size:23px}
h3{font-size:18px;margin:28px 0 6px}
p,ul,ol,blockquote,pre{margin:12px 0}
ul,ol{padding-left:1.5em}
li{padding-left:4px;margin-bottom:9px}
main>.guide-topic{padding:9px 16px;list-style:none;background:#f4f3e8;border-radius:12px}
main>.guide-topic li{margin:0;padding:8px 0;line-height:1.9}
main>.guide-topic li+li{border-top:1px solid #e3ddca}
main>.guide-topic strong{display:inline-block;min-width:5em}
main>.guide-topic a{display:inline-block}
a:focus-visible{outline:2px solid #97502b;outline-offset:3px}
h2:target{border-color:#267268}
li::marker,h3{color:#8f4826;font-weight:650}
a{color:#116354;text-underline-offset:4px}
img{display:block;max-width:100%;height:auto;margin:16px auto;border:1px solid #e2dac7;border-radius:12px}
td img{width:100%;margin:0;min-width:0;border:0;border-radius:5px}
blockquote{margin:16px 0;padding:4px 18px;border-left:3px solid #b67244;background:#f5ecdc}
code{font: .91em/1.65 ui-monospace,Consolas,monospace;background:#eeeade;border-radius:5px;padding:2px 4px}
pre{overflow:auto;background:#eeeade;border-radius:9px;padding:10px}
table{border-collapse:collapse;table-layout:fixed;width:100%;margin:16px 0}
th,td{border:1px solid #d9d1bb;text-align:left;vertical-align:top;padding:9px 12px}
th{background:#ebeede}
table:not(:has(img)) th:first-child:nth-last-child(2){width:30%}
footer{font-size:14px}
@media(max-width:620px){body{font-size:15px}header,footer{padding:17px 4px}header span{font-size:11px}main{padding:20px 15px}th,td{font-size:14px;padding:6px}td:has(img){padding:2px}h2{font-size:21px;margin-top:24px;padding-top:19px}}
@media screen and (max-width:620px){
  main>.guide-topic strong{display:block}
  :is(.guide-start,table:has(img)) thead{display:block;height:1px;overflow:hidden;clip-path:inset(50%)}
  :is(.guide-start,table:has(img)),:is(.guide-start,table:has(img)) :is(tbody,tr,td){display:block}
  .guide-start tbody tr{margin:12px 0;border:1px solid #ddd5c1;border-radius:12px;background:#fffcf3}
  .guide-start td{border:0;padding:9px 13px;line-height:1.75}
  .guide-start td:first-child{border-radius:11px 11px 0 0;font-weight:700;background:#edf0e3;color:#1b5146;font-size:16px}
  .guide-start td+td{padding-bottom:8px}
  .guide-start td+td+td{padding-top:0;padding-bottom:12px}
  .guide-start td+td::before,table:has(img) td[data-guide-label]::before{display:block;content:attr(data-guide-label);color:#94502e;font-weight:650;font-size:13px;letter-spacing:.04em}
  table:has(img) td{width:min(356px,100%);margin:12px auto;border-radius:10px;padding:5px}
  table:has(img) td[data-guide-label]::before{padding:3px 5px 6px}
}
@media print{body,main{background:white}main{padding:0;border:none;box-shadow:none}header,footer{display:none}h2,h3{break-after:avoid}img,tr{break-inside:avoid}pre{white-space:pre-wrap}}
body{background:linear-gradient(155deg,#f1eedf,#f5f3e9 32%,#ece5d3) fixed;background-color:#f1eedf}
:root{scroll-padding-top:14px}
.guide-layout{position:relative;margin:auto;width:min(1160px,94%);display:grid;gap:24px;grid-template-columns:208px minmax(0,1fr);align-items:start}
header,footer{width:min(1160px,94%)}
main{margin:0;width:100%}
.guide-links{position:sticky;top:18px;z-index:5;display:grid;gap:5px;border-radius:16px;padding:16px 11px;border:1px solid #d8d1bc;background:#fcf9ef;box-shadow:0 6px 32px #574c340e}
.guide-links strong{padding:2px 8px 9px;color:#425850;font-size:14px}
.guide-links a{display:flex;gap:10px;align-items:center;min-height:44px;padding:8px 10px;font-size:15px;line-height:1.5;text-decoration:none;border-radius:8px}
.guide-links a:hover,.guide-links a:focus-visible{background:#e4efe4}
.guide-links a span{color:#99502e;font:12px ui-monospace,monospace}
.guide-links small{padding:10px 8px 2px;margin-top:6px;border-top:1px solid #d8d1bc;color:#50625b;font-size:13px}
h2:target{border-top:2px solid #267268;color:#146251}
h1{font-weight:740}
@media screen and (max-width:990px),screen and (max-height:560px){
 :root{scroll-padding-top:65px}
 .guide-layout{display:block;width:min(900px,96%)}
 .guide-links{top:4px;grid-template-columns:repeat(6,1fr);margin:0 0 10px;gap:2px;padding:4px;border-radius:12px}
 .guide-links a{justify-content:center;text-align:center;white-space:nowrap;padding-inline:2px;font-size:14px}
 .guide-links strong,.guide-links small,.guide-links span,.guide-links em{display:none}
}
@media screen and (max-width:380px){
 .guide-links a{font-size:13px}
}
@media screen and (prefers-color-scheme: dark){
 body{color:#e0e7de;background:#10201e}
 header span,footer,.guide-links strong,.guide-links small{color:#c2d0c8}
 main,.guide-links{background:#182d29;border-color:#43534a}
 h1,h2,h3{color:#e9ecdb}
 a,.guide-links a{color:#a7dfc7}
 header a{color:#132a24;background:#b7e7d0}
 .guide-links a span,li::marker,h3{color:#efb486}
 .guide-links a:hover,.guide-links a:focus-visible,main>.guide-topic,th,pre,code{background:#243b35}
 .guide-links small,main>.guide-topic li+li,h2,td,th,img{border-color:#43534a}
 h2:target{border-color:#a4dfca;color:#a4dfca}
 blockquote{background:#342d23;border-left-color:#dfae7c}
 a:focus-visible{outline-color:#efb486}
}
@media screen and (max-width:620px) and (prefers-color-scheme:dark){
 .guide-start tbody tr{border-color:#43534a;background:#182d29}
 .guide-start td:first-child{color:#c8ecd8;background:#243b35}
 .guide-start td+td::before,table:has(img) td[data-guide-label]::before{color:#efb486}
}
.guide-areas{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-block:18px 24px;font-size:0}
.guide-areas a{display:flex;align-items:center;justify-content:center;min-height:46px;padding:5px 8px;font-size:15px;font-weight:650;letter-spacing:.04em;text-decoration:none;border:1px solid #b8c7b8;background:#ebf0e4;border-radius:11px}
.guide-areas a:hover,.guide-areas a:focus-visible{background:#d9e9d9}
.guide-topic{font-size:15px}
main>.guide-topic li{display:grid;grid-template-columns:7em minmax(0,1fr);padding-block:12px;line-height:2.05}
main>.guide-topic strong{color:#754322}
main>.guide-topic li a{display:inline}
h2[data-section]{display:flex;align-items:center;gap:12px}
h2[data-section]::before{content:attr(data-section);display:inline-grid;place-items:center;font:600 14px/1 ui-monospace,monospace;color:#fcf9ed;background:#216658;width:35px;height:35px;border-radius:50%}
@media screen and (max-width:620px){
  .guide-areas{grid-template-columns:1fr 1fr}
  main>.guide-topic li{display:block;padding-block:13px}
  main>.guide-topic strong{margin-bottom:2px}
  main>.guide-topic li a{display:inline-block;max-width:100%}
  h2[data-section]{gap:9px;font-size:20px}
}
@media screen and (prefers-color-scheme:dark){
  .guide-areas a{background:#223c35;border-color:#4b665b}
  .guide-areas a:hover,.guide-areas a:focus-visible{background:#2e5249}
  main>.guide-topic strong{color:#f0bf88}
  h2[data-section]::before{background:#a7dfc7;color:#17352c}
}
@media print{.guide-areas{display:none} main>.guide-topic li{display:block}}
@media print{.guide-links{display:none}.guide-layout{display:block;width:100%}body{background:white}main{width:100%}}
`
const page = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>星轨 · 图文教程 ${version}</title><style>${css}</style></head>
<body id="top"><header><span>星轨　/　CODEX ORBIT　${version}</span><a href="http://127.0.0.1:43127/" target="_blank" rel="noreferrer noopener">打开本机看板 ↗</a></header>
<div class="guide-layout"><nav class="guide-links" aria-label="教程快捷目录">
<strong>使用指南</strong>
<a href="#top"><span>01</span>顶部</a>
<a href="#下载与启动"><span>02</span>安装</a>
<a href="#手机访问"><span>03</span>手机</a>
<a href="#远程控制"><span>04</span>控制</a>
<a href="#全项目任务台"><span>05</span>接管</a>
<a href="#常见问题"><span>06</span>排查</a>
<small>使用浏览器的页面查找可搜索全文。在电脑上按 Ctrl + F。</small>
</nav><main>${html}</main></div><footer>星轨 · 本机任务看板与远程控制<a href="#top">回到顶部 ↑</a></footer></body></html>`
writeFileSync(process.argv[2], page)
