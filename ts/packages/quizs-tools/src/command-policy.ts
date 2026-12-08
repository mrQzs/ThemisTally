import {QuizsError} from '@themis/quizs-contracts';
import {validateWorktreePath} from './windows-path.ts';

// D7: the gate role runs `python -m pytest` and read-only git directly, never through a shell. This is ex-ante policy only:
// conftest.py, the tests, ini-file addopts and filters in the repository's own .git/config still run code in the worktree,
// and only the OS execution domain contains that.
export interface CommandProfile {
  python:string;git:string;
  // System and global git config are hidden; these keys restore how the worktree was checked out.
  gitConfig:Record<string,string>;
  // TT M11 (the gate author), both opt-in and both inside the same OS execution domain as pytest, which already runs any
  // Python the worktree holds (conftest.py, the tests): `python -c CODE ...` and `python FILE.py ...` under the same flags as
  // pytest (PYTHON_FLAGS), so a quick check needs no throwaway test; `node FILE.js|.mjs|.cjs ...` with no node option before the file.
  pythonScripts?:boolean;
  node?:string;
  // TT M11, for a gate's npm/vitest pipelines: directories put on the PATH of pytest, python and node (node, npm, bun, git).
  // The runner places a requested PATH after the program's own directory and before System32. Not a boundary: anything in
  // the domain can start a program by absolute path; this only lets the tools find each other.
  pathEntries?:string[];
  // TT M11: a directory kept across turns for the npm and bun caches. The caller creates it and gives it a Low mandatory
  // label (icacls DIR /setintegritylevel (OI)(CI)low); without the label the Low IL child cannot write it.
  cacheRoot?:string;
}
export interface ResolvedCommand {program:'pytest'|'git'|'npm'|'python'|'node';application:string;argv:string[];commandLine:string;environment:Record<string,string>}
export type CommandDenial='PROGRAM'|'SUBCOMMAND'|'OPTION'|'VALUE'|'POSITIONAL'|'ARGUMENT_FORM';
export type CommandDecision={kind:'allowed';command:ResolvedCommand}|{kind:'denied';reason:CommandDenial;argument:number|null};

const GIT_CONFIG_KEYS=new Set(['core.autocrlf','core.eol','core.safecrlf','core.symlinks','core.ignorecase','core.precomposeunicode']);
const MAX_ARGUMENTS=64;
const TEXT=/^[^\u0000-\u001f\u007f]{1,512}$/u;
const COUNT=/^[0-9]{1,6}$/u;
// %G placeholders (with any +, - or space modifier) verify signatures by running gpg. A value with no %, no format: prefix
// and no builtin name is looked up as a pretty.<name> alias from repository config, which could expand to %G.
const FORMAT=/^(?!.*%[+\- ]?G)(?=.{1,512}$)(oneline|short|medium|full|fuller|reference|raw|t?format:.*|.*%.*)$/u;
// Option tables are exact spellings. A flag maps to null; a value option maps to the pattern of its value, taken from the
// `--name=value` form when the key contains '=' and from the next argument otherwise.
type Options=Record<string,RegExp|null>;
// Output and report-format options only: none of them loads code, writes a file, or changes which tests are
// selected. Everything that can (config files, -o/-p, basetemp, junitxml, pastebin, cache/last-failed
// selection, doctest/import-mode/assert rewrites) stays outside the table and is denied as OPTION.
const PYTEST:Options={'-q':null,'-qq':null,'-v':null,'-vv':null,'-x':null,'-s':null,'-l':null,'--exitfirst':null,'--showlocals':null,
  '--collect-only':null,'--co':null,'--no-header':null,'--strict-markers':null,'-k':TEXT,'-m':TEXT,
  '--tb=':/^(auto|long|short|line|native|no)$/u,'--maxfail=':COUNT,'--durations=':COUNT,'-r':/^[fEsxXpPaAwN]{1,12}$/u,
  // Added in run-020: report-format options the gate role legitimately needs.
  '--quiet':null,'--verbose':null,           // long spellings of -q / -v
  '--disable-warnings':null,                 // suppresses the warnings summary section
  '--full-trace':null,                       // full traceback formatting instead of the short form
  '--color=':/^(yes|no|auto)$/u,             // terminal colouring of the report
  '--code-highlight=':/^(yes|no)$/u,         // syntax highlighting inside the report
  '--capture=':/^(no|fd|sys|tee-sys)$/u,     // capture method; -s is the no shorthand already allowed
  '--tbstyle=':/^(auto|long|short|line|native|no)$/u, // documented alias of --tb=
  '--show-capture=':/^(no|stdout|stderr|log|all)$/u,  // which captured output a failure report shows
  // Attached spellings of the -r summary characters above (the separated form -r fE already worked).
  '-rA':null,'-ra':null,'-rf':null,'-rE':null,'-rs':null,'-rx':null,'-rX':null,'-rp':null,'-rP':null,'-rw':null,'-rN':null};
const DIFF_OUTPUT:Options={'--stat':null,'--shortstat':null,'--numstat':null,'--name-only':null,'--name-status':null,'-w':null,
  '--ignore-all-space':null,'--ignore-space-change':null,'--unified=':COUNT,'--word-diff':null};
const GIT:Record<string,Options>={
  status:{'-s':null,'--short':null,'-b':null,'--branch':null,'--long':null,'--porcelain':null,'--porcelain=':/^v[12]$/u,
    '--untracked-files=':/^(no|normal|all)$/u,'--ignored':null},
  log:{...DIFF_OUTPUT,'--oneline':null,'-p':null,'--patch':null,'--graph':null,'--decorate':null,'--no-decorate':null,'--follow':null,
    '--reverse':null,'--first-parent':null,'--no-merges':null,'--max-count=':COUNT,'-n':COUNT,'--format=':FORMAT,'--pretty=':FORMAT,
    '--since=':TEXT,'--until=':TEXT,'--author=':TEXT,'--grep=':TEXT},
  diff:{...DIFF_OUTPUT,'--cached':null,'--staged':null,'--check':null,'--exit-code':null},
  show:{...DIFF_OUTPUT,'--oneline':null,'-s':null,'--no-patch':null,'--format=':FORMAT,'--pretty=':FORMAT},
  'rev-parse':{'--show-toplevel':null,'--show-prefix':null,'--is-inside-work-tree':null,'--abbrev-ref':null,'--verify':null,
    '--short':null,'--short=':COUNT,'-q':null,'--quiet':null},
  'ls-files':{'--cached':null,'--modified':null,'--others':null,'--deleted':null,'--exclude-standard':null,'--stage':null,
    '--unmerged':null,'--error-unmatch':null},
};
// Quizs-owned flags: no pager, no index refresh writes, no fsmonitor hook, no signature verification (gpg), no external
// diff or textconv programs.
const GIT_PREFIX=['--no-pager','--no-optional-locks','-c','core.fsmonitor=false','-c','log.showSignature=false','-c','color.ui=never'];
const GIT_DIFF_FLAGS=['--no-ext-diff','--no-textconv'];
const REVISION=/^[A-Za-z0-9_@][A-Za-z0-9._/@^~{}:+-]{0,255}$/u;
const NODE_ID=/^[^\u0000-\u001f\u007f]{1,1024}$/u;
// `python -m pytest` puts the cwd first on sys.path before pytest loads, so a pytest.py in the worktree would run instead.
// -I keeps the cwd off while the pinned pytest, _pytest and pluggy load; the bootstrap then adds it first, as -m would.
// Everything imported after that resolves against the worktree first, including stdlib modules pytest's own plugins load
// late (xml, pdb, unittest on 3.13). That is the same exposure as conftest.py, contained only by the OS domain.
// Entry-point plugins stay off: one that starts its own interpreters (xdist) would load the worktree copy again.
// pytest.main, not pytest.console_main: pytest 9 warns that the console entry point goes away in pytest 10.
const PYTEST_BOOTSTRAP='import os,sys,pytest;sys.path.insert(0,os.getcwd());raise SystemExit(pytest.main())';
// Every interpreter Quizs starts: -I keeps PYTHON* variables, the user site and the cwd off sys.path; -B writes no .pyc into
// the worktree; -X utf8 (TT M13) is UTF-8 mode, which -I would otherwise drop with PYTHONUTF8. Under a cp1252 console encoding
// pytest turns a whole report into \uXXXX escapes once one character does not encode, and print() of such text raises; the
// output is decoded as UTF-8 either way (command-output.ts).
const PYTHON_FLAGS=['-I','-B','-X','utf8'];
// -r with its summary characters attached in any combination (-rfE is how ThemisTally's own kernel runs a gate).
const PYTEST_REPORT_CHARS=/^-r[fEsxXpPaAwN]{1,12}$/u;
// The code of `python -c` may span lines: tab, LF and CR pass, every other control character is still malformed.
const CONTROL=/[\u0000-\u001f\u007f]/u,CODE_CONTROL=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const DIRECTORY=/^[A-Za-z]:\\[^";\u0000-\u001f]{1,240}$/u;

// What pytest, python and node get from the profile's toolchain switches: the PATH entries and the persistent caches.
function toolchainEnvironment(profile:CommandProfile):Record<string,string> {
  return {...(profile.pathEntries?.length?{PATH:profile.pathEntries.join(';')}:{}),
    ...(profile.cacheRoot!==undefined?{npm_config_cache:`${profile.cacheRoot}\\npm`,BUN_INSTALL_CACHE_DIR:`${profile.cacheRoot}\\bun`,
      npm_config_update_notifier:'false',npm_config_fund:'false',npm_config_audit:'false'}:{})};
}

export function validateCommandProfile(profile:CommandProfile):void {
  for(const path of [profile.python,profile.git,...(profile.node!==undefined?[profile.node]:[])])
    if(typeof path!=='string'||!/^[A-Za-z]:\\[^"\u0000-\u001f]+\.exe$/iu.test(path))throw new QuizsError('USAGE','Command programs must be absolute .exe paths',2);
  if(profile.pythonScripts!==undefined&&typeof profile.pythonScripts!=='boolean')throw new QuizsError('USAGE','pythonScripts must be a boolean',2);
  const directories=[...(profile.pathEntries??[]),...(profile.cacheRoot!==undefined?[profile.cacheRoot]:[])];
  if(profile.pathEntries!==undefined&&(!Array.isArray(profile.pathEntries)||profile.pathEntries.length>8||new Set(profile.pathEntries).size!==profile.pathEntries.length))
    throw new QuizsError('USAGE','pathEntries is a list of at most 8 distinct directories',2);
  for(const directory of directories)
    if(typeof directory!=='string'||!DIRECTORY.test(directory))throw new QuizsError('USAGE','Toolchain directories must be absolute paths without quotes or semicolons',2);
  for(const [key,value] of Object.entries(profile.gitConfig??{}))
    if(!GIT_CONFIG_KEYS.has(key)||!/^[A-Za-z0-9_-]{1,32}$/u.test(value))throw new QuizsError('USAGE','Only checkout-semantics git config keys may be pinned',2);
}

export function authorizeCommand(argv:readonly string[],profile:CommandProfile):CommandDecision {
  const denied=(reason:CommandDenial,argument:number|null):CommandDecision=>({kind:'denied',reason,argument});
  if(argv.length===0||argv.length>MAX_ARGUMENTS)return denied('ARGUMENT_FORM',null);
  const code=profile.pythonScripts===true&&argv[0]==='python'&&argv[1]==='-c'?2:-1;
  const malformed=argv.findIndex((part,index)=>typeof part!=='string'||part===''||Buffer.byteLength(part)>4096||!part.isWellFormed()||
    (index===code?CODE_CONTROL:CONTROL).test(part));
  if(malformed>=0)return denied('ARGUMENT_FORM',malformed);
  if(argv[0]==='python'){
    if(argv[1]==='-m'){
      if(argv[2]!=='pytest')return denied('PROGRAM',2);
      const rejected=checkArguments(argv,3,PYTEST,false);
      if(rejected)return rejected;
      // -B and no:cacheprovider keep .pyc files and .pytest_cache out of the worktree.
      const command=[profile.python,...PYTHON_FLAGS,'-c',PYTEST_BOOTSTRAP,'-p','no:cacheprovider',...argv.slice(3)];
      return allowed('pytest',command,{PYTEST_DISABLE_PLUGIN_AUTOLOAD:'1',...toolchainEnvironment(profile)});
    }
    if(profile.pythonScripts!==true)return denied('OPTION',1);
    // Arguments after the code or the file are the script's own data.
    if(argv[1]==='-c')return argv.length<3?denied('VALUE',2):allowed('python',[profile.python,...PYTHON_FLAGS,...argv.slice(1)],toolchainEnvironment(profile));
    if(!scriptPath(argv[1],/\.py$/iu))return denied(argv[1]?.startsWith('-')?'OPTION':'POSITIONAL',argv.length>1?1:null);
    return allowed('python',[profile.python,...PYTHON_FLAGS,...argv.slice(1)],toolchainEnvironment(profile));
  }
  if(argv[0]==='node'&&profile.node!==undefined){
    // Nothing may come before the file: --require, --import, --eval, --inspect and the like load or expose code.
    if(!scriptPath(argv[1],/\.(?:js|mjs|cjs)$/iu))return denied(argv[1]?.startsWith('-')?'OPTION':'POSITIONAL',argv.length>1?1:null);
    return allowed('node',[profile.node,...argv.slice(1)],toolchainEnvironment(profile));
  }
  if(argv[0]!=='git')return denied('PROGRAM',0);
  const subcommand=argv[1]!,options=Object.hasOwn(GIT,subcommand)?GIT[subcommand]:undefined;
  if(!options)return denied('SUBCOMMAND',argv.length>1?1:null);
  const rejected=checkArguments(argv,2,options,true);
  if(rejected)return rejected;
  const config=Object.entries(profile.gitConfig).flatMap(([key,value])=>['-c',`${key}=${value}`]);
  const command=[profile.git,...GIT_PREFIX,...config,subcommand,...(['log','diff','show'].includes(subcommand)?GIT_DIFF_FLAGS:[]),...argv.slice(2)];
  return allowed('git',command,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0',GIT_ATTR_NOSYSTEM:'1'});

  function allowed(program:ResolvedCommand['program'],command:string[],environment:Record<string,string>):CommandDecision {
    // Program lookup must never consult the worktree: the runner passes `application` as lpApplicationName.
    return {kind:'allowed',command:{program,application:command[0]!,argv:command,commandLine:windowsCommandLine(command),
      environment:{...environment,NoDefaultCurrentDirectoryInExePath:'1'}}};
  }
}

function checkArguments(argv:readonly string[],start:number,options:Options,git:boolean):CommandDecision|null {
  let pathsOnly=false;
  for(let index=start;index<argv.length;index++){
    const part=argv[index]!;
    if(git&&part==='--'&&!pathsOnly){pathsOnly=true;continue;}
    if(!pathsOnly&&part.startsWith('-')){
      const equals=part.indexOf('=');
      if(equals>0){
        const pattern=options[part.slice(0,equals+1)];
        if(pattern===undefined)return {kind:'denied',reason:'OPTION',argument:index};
        if(!pattern!.test(part.slice(equals+1)))return {kind:'denied',reason:'VALUE',argument:index};
        continue;
      }
      // git's -<n> is shorthand for --max-count=<n>.
      if(git&&argv[start-1]==='log'&&/^-[1-9][0-9]{0,5}$/u.test(part))continue;
      // TT M16: -U<n> is the attached short form of --unified=<n>, allowed wherever the long form is and with its value pattern.
      const unified=git&&part.startsWith('-U')?options['--unified=']:undefined;
      if(unified){
        if(!unified.test(part.slice(2)))return {kind:'denied',reason:'VALUE',argument:index};
        continue;
      }
      if(!git&&PYTEST_REPORT_CHARS.test(part))continue;
      if(!Object.hasOwn(options,part))return {kind:'denied',reason:'OPTION',argument:index};
      const pattern=options[part];
      if(pattern===null)continue;
      const value=argv[index+1];
      if(value===undefined||!pattern!.test(value))return {kind:'denied',reason:'VALUE',argument:index+1};
      index++;continue;
    }
    if(!positional(part,git&&!pathsOnly))return {kind:'denied',reason:'POSITIONAL',argument:index};
  }
  return null;
}

function scriptPath(part:string|undefined,extension:RegExp):boolean {
  if(part===undefined||part.startsWith('-')||!extension.test(part))return false;
  try{validateWorktreePath(part);return true;}catch{return false;}
}

// A pytest node id is a worktree path with optional ::selectors; git takes revisions before `--` and paths after it.
function positional(part:string,revisionAllowed:boolean):boolean {
  if(part.startsWith('-'))return false;
  if(revisionAllowed&&REVISION.test(part))return true;
  const separator=part.indexOf('::'),path=separator<0?part:part.slice(0,separator);
  if(separator>=0&&(revisionAllowed||!NODE_ID.test(part.slice(separator+2))))return false;
  try{validateWorktreePath(path);return true;}catch{return false;}
}

// MSVCRT/CommandLineToArgvW quoting: backslashes double only before a quote or the closing quote.
export function windowsCommandLine(argv:readonly string[]):string {
  return argv.map(part=>{
    if(part!==''&&!/[\s"]/u.test(part))return part;
    let quoted='"',slashes=0;
    for(const char of part){
      if(char==='\\'){slashes++;continue;}
      quoted+=char==='"'?'\\'.repeat(slashes*2+1)+'"':'\\'.repeat(slashes)+char;
      slashes=0;
    }
    return quoted+'\\'.repeat(slashes*2)+'"';
  }).join(' ');
}

// The bash tool description quotes the subcommand list rendered from the same table authorizeCommand
// enforces, so it cannot drift from the policy. Full option enumeration is deliberately not embedded:
// the snapshot schema budgets each tool description at 1024 characters, and the description states the
// closed-table semantics instead of duplicating every spelling.
export function bashCommandContract():string {
  return Object.keys(GIT).join(', ');
}
