import { createECDH } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function generateVapidKeys() {
  const pair=createECDH('prime256v1');
  const publicKey=pair.generateKeys().toString('base64url');
  const raw=pair.getPrivateKey();
  const privateKey=Buffer.alloc(32);
  raw.copy(privateKey,privateKey.length-raw.length);
  return {publicKey,privateKey:privateKey.toString('base64url')};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {publicKey,privateKey}=generateVapidKeys();
  console.log(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}`);
}
