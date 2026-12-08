import { QuizsError } from '@themis/quizs-contracts';
import { localAuthorizationSchema, LOCAL_PERMISSION_REVISION } from '@themis/quizs-contracts/authorization';
import type { LocalAuthorization } from '@themis/quizs-contracts/authorization';
import { createSchemaValidator } from '@themis/quizs-contracts/schema';
const validate=createSchemaValidator().compile(localAuthorizationSchema);
/** A caller-owned local grant. It is not a TT ticket, broker authorization or OS sandbox. */
export class LocalPermissions {
  readonly #scope:LocalAuthorization;
  readonly #revocation=new AbortController();
  constructor(options:{taskId:string;roleId:string;tools:readonly string[];policyRevision?:LocalAuthorization['policy_revision']}) {
    const scope:LocalAuthorization={authority:'local_explicit_inputs',task_id:options.taskId,role_id:options.roleId,
      policy_revision:options.policyRevision??LOCAL_PERMISSION_REVISION,granted_tools:[...options.tools].sort()};
    if(!validate(scope))throw new QuizsError('USAGE','Invalid local permission scope',2);
    Object.freeze(scope.granted_tools);this.#scope=Object.freeze(scope);
  }
  get signal():AbortSignal{return this.#revocation.signal;}
  snapshot():LocalAuthorization{return this.#scope;}
  revoke():void{this.#revocation.abort();}
  assertActive():void{if(this.signal.aborted)throw new QuizsError('POLICY_REVOKED','Local permission grant was revoked',6);}
  assertTools(tools:readonly string[]):void {
    this.assertActive();
    if(tools.some(name=>!this.#scope.granted_tools.includes(name)))throw new QuizsError('POLICY_AUTHORITY','Requested tools exceed the local permission grant',6);
  }
}
