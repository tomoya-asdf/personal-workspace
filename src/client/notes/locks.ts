import { api } from '../api.js';

export type Resource='notes'|'attachments';

function requestPassword(title:string,setting=false):Promise<string|null>{
  const dialog=document.createElement('dialog');
  dialog.className='password-dialog';
  dialog.innerHTML=`<form><div class="dialog-head"><h2></h2></div><div class="dialog-body"><label>パスワード<input type="password" name="password" minlength="8" maxlength="256" required autocomplete="${setting?'new-password':'current-password'}"></label>${setting?'<label>パスワードの確認<input type="password" name="confirmation" minlength="8" maxlength="256" required autocomplete="new-password"></label><small>8〜256文字。忘れないように保管してください。</small>':''}</div><div class="dialog-actions"><button type="button" data-cancel>キャンセル</button><button class="primary">${setting?'設定':'解除'}</button></div></form>`;
  dialog.querySelector('h2')!.textContent=title;
  const input=dialog.querySelector('input')!;
  const confirmation=dialog.querySelector<HTMLInputElement>('[name=confirmation]');
  confirmation?.addEventListener('input',()=>confirmation.setCustomValidity(''));
  input.addEventListener('input',()=>confirmation?.setCustomValidity(''));
  return new Promise(resolve=>{
    let value:string|null=null;
    dialog.querySelector('form')!.addEventListener('submit',event=>{
      event.preventDefault();event.stopPropagation();
      if(confirmation&&confirmation.value!==input.value){confirmation.setCustomValidity('パスワードが一致しません');confirmation.reportValidity();return;}
      value=input.value;dialog.close();
    });
    dialog.querySelector('[data-cancel]')!.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{dialog.remove();resolve(value);},{once:true});
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
  });
}

export async function unlock(resource:Resource,id:string){
  const status=await api<{locked:boolean}>(`/${resource}/${id}/access`);
  if(!status.locked)return true;
  const password=await requestPassword('パスワードロックを解除');
  if(password===null)return false;
  await api(`/${resource}/${id}/unlock`,'POST',{password});
  return true;
}

export async function setRecordLock(resource:Resource,id:string,action:'set'|'remove'|'relock'){
  if(action==='relock')await api(`/${resource}/${id}/lock`,'POST',{});
  else{
    if(!await unlock(resource,id))return false;
    const password=action==='remove'?null:await requestPassword('パスワードを設定',true);
    if(action==='set'&&password===null)return false;
    if(action==='remove'&&!confirm('パスワードロックを解除しますか？'))return false;
    await api(`/${resource}/${id}/lock`,'POST',{password});
  }
  return true;
}
