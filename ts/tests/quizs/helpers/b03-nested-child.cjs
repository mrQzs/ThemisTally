// B-03 nested-Job containment child: records its own pid, spawns a detached grandchild
// (a breakaway attempt that must stay inside the runner's nested Job), records the
// grandchild pid, then outlives the runner deadline.
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const cwd=process.argv[2];
const grand=spawn(process.execPath,['-e','setTimeout(()=>{},120000)'],{detached:true,stdio:'ignore'});
grand.unref();
fs.writeFileSync(path.join(cwd,'child.pid'),String(process.pid));
fs.writeFileSync(path.join(cwd,'grandchild.pid'),String(grand.pid));
setTimeout(()=>{},120000);