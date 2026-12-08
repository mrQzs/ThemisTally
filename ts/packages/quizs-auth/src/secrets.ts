import { QuizsError } from '@themis/quizs-contracts';

export function validateSecret(value:string):void {
  if(typeof value!=='string'||value.length<1||value.length>1024||!value.isWellFormed()||/[\u0000-\u001f\u007f]/.test(value)){
    throw new QuizsError('CREDENTIAL_INPUT','Credential must be 1..1024 UTF-16 units without control characters',2);
  }
}

/** A publication guard for explicitly registered secrets, not a general information-flow proof. */
export class SecretGuard {
  #patterns=new Set<string>();
  #secrets=new Set<string>();
  register(value:string):void {
    validateSecret(value);
    if(this.#secrets.has(value))return;
    if(this.#secrets.size>=16)throw new QuizsError('CREDENTIAL_LIMIT','At most 16 credentials may be active',2);
    this.#secrets.add(value);
    for(const form of new Set([value,value.normalize('NFC'),value.normalize('NFD')])){
      this.#patterns.add(form);
      let escaped=form;
      for(let i=0;i<3;i++){escaped=JSON.stringify(escaped).slice(1,-1);this.#patterns.add(escaped);}
      this.#patterns.add(encodeURIComponent(form));
      this.#patterns.add(Buffer.from(form).toString('base64'));
      this.#patterns.add(Buffer.from(form).toString('base64url'));
      this.#patterns.add(form.split('').map(c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')).join(''));
    }
  }
  assertSafe(value:unknown):void {
    if(this.#patterns.size===0)return;
    const active=new WeakSet<object>();let nodes=0,bytes=0;
    const invalid=()=>new QuizsError('SECRET_SCAN_INPUT','Value cannot be checked safely',6);
    const text=(value:string)=>{
      bytes+=Buffer.byteLength(value);if(bytes>16*1024*1024)throw invalid();
      for(const pattern of this.#patterns)if(value.includes(pattern))throw new QuizsError('SECRET_BOUNDARY','Managed secret reached a forbidden boundary',6);
    };
    const visit=(value:unknown,depth:number):void=>{
      if(++nodes>100000||depth>64)throw invalid();
      if(typeof value==='string'){text(value);return;}
      if(value===null||value===undefined||typeof value==='boolean'||typeof value==='number'||typeof value==='bigint')return;
      if(typeof value!=='object')throw invalid();
      if(value instanceof Uint8Array){text(Buffer.from(value).toString('utf8'));return;}
      if(active.has(value))throw invalid();active.add(value);
      let hasAccessor=false;
      for(const key of Reflect.ownKeys(value)){
        text(typeof key==='symbol'?key.description??'':key);
        const descriptor=Object.getOwnPropertyDescriptor(value,key)!;
        if(descriptor.get||descriptor.set){hasAccessor=true;continue;}
        visit(descriptor.value,depth+1);
      }
      if(hasAccessor)throw invalid();
      active.delete(value);
    };
    visit(value,0);
  }
}
