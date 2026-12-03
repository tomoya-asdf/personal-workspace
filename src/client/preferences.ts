export function readPreference(key:string) {
  try{return localStorage.getItem('workspace.'+key);}
  catch{return null;}
}

export function savePreference(key:string,value:string) {
  try{localStorage.setItem('workspace.'+key,value);}
  catch{/* The current page still uses the preference. */}
}
