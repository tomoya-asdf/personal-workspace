export type RichEditor={getMarkdown():string;destroy():void};
export type Vendor={renderMarkdown:(s:string)=>string; enhance:(root:ParentNode)=>Promise<void>; createEditor:(el:HTMLElement,md:string)=>RichEditor};
export let vendor:Vendor|undefined;
export async function loadVendor(){try{const path='/assets/vendor/editor.js';vendor=await import(path) as Vendor;return true;}catch{return false;}}
