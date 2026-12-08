import type { Readable, Writable } from 'node:stream';
import { QuizsError } from '@themis/quizs-contracts';
import { validateSecret } from './secrets.ts';

/** An actual interactive TTY is required; pipe input is never a credential transport. */
type TerminalInput=Readable&{isTTY?:boolean;isRaw?:boolean;setRawMode?:(value:boolean)=>unknown};
type TerminalOutput=Writable&{isTTY?:boolean};
export function readHiddenSecret(input:TerminalInput=process.stdin,output:TerminalOutput=process.stderr):Promise<string> {
  const denied=()=>new QuizsError('CREDENTIAL_INPUT','Credential input requires a terminal and a valid bounded value',2);
  if(!input.isTTY||!output.isTTY||typeof input.setRawMode!=='function')return Promise.reject(denied());
  const setRawMode=input.setRawMode.bind(input);
  return new Promise((resolve,reject)=>{
    let value='',settling=false,settled=false,inputRestored=false,outputFinished=false,success=true;
    const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
    const wasRaw=input.isRaw??false,wasFlowing=input.readableFlowing===true;
    const done=(ok:boolean)=>{
      if(settled)return;settled=true;
      if(input.errored)ok=false;else input.off('error',inputError);
      if(ok)resolve(value);else reject(denied());
    };
    const maybeDone=()=>{if(inputRestored&&outputFinished)done(success);};
    const wrote=(ok:boolean)=>{success=success&&ok;outputFinished=true;maybeDone();};
    const finish=(ok:boolean)=>{
      if(settling)return;settling=true;success=ok;
      input.off('data',data);input.off('end',end);
      try{setRawMode(wasRaw);}catch{success=false;}
      // Pausing inside the data callback can race Node's stdin read restart on Windows.
      // Restore after that read cycle and do not resolve while the owned input handle is still active.
      if(wasFlowing)inputRestored=true;
      else setImmediate(()=>{try{input.pause();}catch{success=false;}inputRestored=true;maybeDone();});
      if(output.destroyed||output.errored){output.off('error',end);wrote(false);return;}
      try{output.write('\n',error=>{
        if(error){wrote(false);return;} // Keep the once('error') handler until the Writable emits the failed-write error.
        output.off('error',end);wrote(true);
      });}catch{output.off('error',end);wrote(false);}
    };
    const end=()=>{if(settling)wrote(false);else finish(false);};
    const inputError=()=>{success=false;if(!settling)finish(false);};
    const data=(chunk:Buffer|string)=>{
      let text:string;
      try{text=typeof chunk==='string'?chunk:decoder.decode(chunk,{stream:true});}catch{finish(false);return;}
      // Bound an entire paste before iterating; trailing data after Enter is rejected.
      if(text.length>2048){finish(false);return;}
      for(let i=0;i<text.length;i++){
        const ch=text[i]!;
        if(ch==='\r'||ch==='\n'){
          if(i!==text.length-1&&!(text.slice(i)==='\r\n')){finish(false);return;}
          try{if(decoder.decode()!=='')throw denied();validateSecret(value);finish(true);}catch{finish(false);}return;
        }
        if(ch==='\x7f'||ch==='\b'){value=Array.from(value).slice(0,-1).join('');continue;}
        if(/[\u0000-\u001f]/.test(ch)){finish(false);return;}
        value+=ch;if(value.length>1024){finish(false);return;}
      }
    };
    try{
      setRawMode(true);input.on('data',data);input.once('end',end);input.once('error',inputError);output.once('error',end);
      output.write('Credential: ');input.resume();
    }catch{finish(false);}
  });
}
