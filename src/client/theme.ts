import { readPreference, savePreference } from './preferences.js';

const system=matchMedia('(prefers-color-scheme: dark)');
const choices={system:'システムに合わせる',light:'ライト',dark:'ダーク'} as const;
type Theme=keyof typeof choices;

function getTheme():Theme{
  const saved=readPreference('theme');
  return saved==='light'||saved==='dark'?saved:'system';
}

let theme=getTheme();
function applyTheme(){
  const dark=theme==='dark'||(theme==='system'&&system.matches);
  document.documentElement.dataset.theme=dark?'dark':'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#141b28':'#1f2b44');
  const select=document.querySelector<HTMLSelectElement>('#workspace-theme');
  if(select)select.value=theme;
}

applyTheme();
system.addEventListener('change',applyTheme);
window.addEventListener('storage',event=>{
  if(event.key===null||event.key==='workspace.theme'){
    theme=getTheme();
    applyTheme();
  }
});

export function changeTheme(value:string){
  if(!Object.hasOwn(choices,value))return;
  theme=value as Theme;
  savePreference('theme',theme);
  applyTheme();
}

export function appearanceSettings(){
  return `<section class="panel appearance"><h2>外観</h2>
    <label>カラーモード<select id="workspace-theme">${Object.entries(choices).map(([key,label])=>
      `<option value="${key}" ${key===theme?'selected':''}>${label}</option>`).join('')}</select></label></section>`;
}
