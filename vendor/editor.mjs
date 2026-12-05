import MarkdownIt from 'markdown-it';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import mermaid from 'mermaid';
import DOMPurify from 'dompurify';
import Editor from '@toast-ui/editor';
import '@toast-ui/editor/dist/toastui-editor.css';
import '@toast-ui/editor/dist/theme/toastui-editor-dark.css';
const md=new MarkdownIt({html:false,linkify:false,breaks:true});
const safeAttachment=/^\/api\/attachments\/[a-f0-9-]+(?:\?download=1)?$/;
md.validateLink=(url)=>safeAttachment.test(url)||/^(https?:\/\/|mailto:|#)/i.test(url);
const image=md.renderer.rules.image;
md.renderer.rules.image=(tokens,i,options,env,self)=>safeAttachment.test(tokens[i].attrGet('src')||'')?image(tokens,i,options,env,self):md.utils.escapeHtml(tokens[i].content||'[外部画像は非表示]');
function mathRender(s,displayMode){return katex.renderToString(s,{displayMode,throwOnError:false,trust:false,strict:'ignore',maxExpand:100,maxSize:20});}
md.inline.ruler.after('escape','workspace_math',(state,silent)=>{const pos=state.pos;if(state.src[pos]!=='$'||state.src[pos+1]==='$')return false;let end=pos+1;while(end<state.posMax){if(state.src[end]==='\n')return false;if(state.src[end]==='\\'){end+=2;continue;}if(state.src[end]==='$')break;end++;}if(end>=state.posMax||end===pos+1)return false;if(!silent)state.push('workspace_math','',0).content=state.src.slice(pos+1,end);state.pos=end+1;return true;});
md.renderer.rules.workspace_math=(tokens,i)=>mathRender(tokens[i].content,false);
const fence=md.renderer.rules.fence;
md.renderer.rules.fence=(tokens,i,options,env,self)=>{const t=tokens[i],kind=t.info.trim();if(kind==='mermaid')return `<pre class="mermaid-source">${md.utils.escapeHtml(t.content)}</pre>`;if(kind==='math')return mathRender(t.content,true);return fence(tokens,i,options,env,self);};
md.block.ruler.before('fence','workspace_math_block',(state,start,end,silent)=>{const line=n=>state.src.slice(state.bMarks[n]+state.tShift[n],state.eMarks[n]);const first=line(start).trim();if(!first.startsWith('$$'))return false;let content='',next=start+1;if(first.length>4&&first.endsWith('$$'))content=first.slice(2,-2);else{if(first!=='$$')return false;while(next<end&&line(next).trim()!=='$$')content+=line(next++)+'\n';if(next>=end)return false;next++;}if(silent)return true;state.push('workspace_math_block','',0).content=content;state.line=next;return true;},{alt:['paragraph','reference','blockquote']});
md.renderer.rules.workspace_math_block=(tokens,i)=>mathRender(tokens[i].content,true);
const listRule=md.renderer.rules.list_item_open;
md.renderer.rules.list_item_open=(tokens,i,opts,env,self)=>{const inline=tokens.slice(i+1,i+4).find(t=>t.type==='inline');const child=inline?.children?.[0];if(child?.type==='text'&&/^\[[ xX]\] /.test(child.content))child.content=(child.content[1]===' '?'☐ ':'☑ ')+child.content.slice(4);return listRule?listRule(tokens,i,opts,env,self):self.renderToken(tokens,i,opts);};
mermaid.initialize({startOnLoad:false,securityLevel:'strict',flowchart:{htmlLabels:false},maxTextSize:20000,maxEdges:200,suppressErrorRendering:true});
let serial=0,queue=Promise.resolve();
export function renderMarkdown(s){return md.render(s||'');}
export async function enhance(root){for(const node of root.querySelectorAll('.mermaid-source:not([data-rendering])')){node.dataset.rendering='1';const source=node.textContent||'';queue=queue.then(async()=>{if(!node.isConnected)return;try{if(source.length>20000||/%%\{|^\s*---\s*$|\bclick\s/im.test(source))throw Error('設定・リンク付き図は非対応');const result=await mermaid.render('workspace-diagram-'+(++serial),source);if(!node.isConnected)return;const box=document.createElement('div');box.className='mermaid-diagram';box.innerHTML=DOMPurify.sanitize(result.svg,{USE_PROFILES:{svg:true,svgFilters:true},FORBID_TAGS:['foreignObject','a','script'],FORBID_ATTR:['href','xlink:href']});node.replaceWith(box);}catch{node.classList.add('diagram-error');node.title='図の描画に失敗しました。Markdown原文を表示しています。';}});}return queue;}
export function createEditor(el,initialValue){return new Editor({el,initialValue,theme:document.documentElement.dataset.theme,initialEditType:'wysiwyg',hideModeSwitch:true,height:'360px',usageStatistics:false,autofocus:false,toolbarItems:[['heading','bold','italic','strike'],['hr','quote'],['ul','ol','task','indent','outdent'],['table','link'],['code','codeblock']],customHTMLSanitizer:html=>DOMPurify.sanitize(html,{FORBID_TAGS:['script','iframe','object','embed','style'],FORBID_ATTR:['srcset','data-act','data-id']})});}
