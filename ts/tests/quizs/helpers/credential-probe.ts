import { CredentialVault } from '@themis/quizs-auth/credentials';
import { SecretGuard } from '@themis/quizs-auth/secrets';
const guard=new SecretGuard();let rejects=false;
await new CredentialVault().use(process.argv[2]!,guard,value=>{
  try{guard.assertSafe(value);}catch{rejects=true;}
});
process.stdout.write(JSON.stringify({available:true,guard_rejects:rejects}));
