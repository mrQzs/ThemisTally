import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {authorizeCommand,validateCommandProfile,windowsCommandLine} from '@themis/quizs-tools/command-policy';
import type {CommandProfile} from '@themis/quizs-tools/command-policy';
import {validateWorktreePath} from '@themis/quizs-tools/windows-path';

const gitExecutable='C:\\Program Files\\Git\\cmd\\git.exe';
const profile:CommandProfile={python:'C:\\Python\\python.exe',git:gitExecutable,gitConfig:{'core.autocrlf':'true'}};

test('worktree paths reject the Windows forms that name another object', ()=>{
  for(const path of ['.','a.txt','src/a.py','tests/test_x.py','console.log','nullable.py','aux1.txt','dir/sub/file'])validateWorktreePath(path);
  for(const path of ['nul','NUL.txt','aux.tar.gz','com1','COM0.log','LPT9','COM¹','lpt³.txt','CONIN$','conout$.x','nul .txt','a.','a ','dir./x','x/y ',
    'a<b','a>b','a|b','a?','a*','a"b','../x','/x','C:x','a\\b','a:stream','//server/share','x//y','./x',''])
    assert.throws(()=>validateWorktreePath(path),{errorClass:'POLICY'},path);
});

test('allowed commands resolve to the pinned program, Quizs-owned flags and environment', ()=>{
  validateCommandProfile(profile);
  const pytest=authorizeCommand(['python','-m','pytest','-q','tests/test_a.py::TestX::test_y[1-2]','-k','not slow','--tb=short'],profile);
  assert.equal(pytest.kind,'allowed');
  if(pytest.kind!=='allowed')return;
  assert.equal(pytest.command.application,profile.python);
  assert.deepEqual(pytest.command.argv.slice(0,6),[profile.python,'-I','-B','-X','utf8','-c']);
  assert.deepEqual(pytest.command.argv.slice(7),['-p','no:cacheprovider','-q','tests/test_a.py::TestX::test_y[1-2]','-k','not slow','--tb=short']);
  assert.deepEqual(pytest.command.environment,{PYTEST_DISABLE_PLUGIN_AUTOLOAD:'1',NoDefaultCurrentDirectoryInExePath:'1'});
  const git=authorizeCommand(['git','log','--oneline','-5','main..HEAD','--','src/a.py'],profile);
  assert.equal(git.kind,'allowed');
  if(git.kind!=='allowed')return;
  assert.deepEqual(git.command.argv,[gitExecutable,'--no-pager','--no-optional-locks','-c','core.fsmonitor=false','-c','log.showSignature=false','-c','color.ui=never',
    '-c','core.autocrlf=true','log','--no-ext-diff','--no-textconv','--oneline','-5','main..HEAD','--','src/a.py']);
  assert.equal(git.command.environment.GIT_CONFIG_GLOBAL,'NUL');
  assert.equal(git.command.commandLine.startsWith('"C:\\Program Files\\Git\\cmd\\git.exe" --no-pager'),true);
  for(const argv of [['git','status','--porcelain=v2','--untracked-files=no'],['git','diff','--cached','--stat','HEAD~1'],
    ['git','show','HEAD:src/a.py','--no-patch'],['git','rev-parse','--show-toplevel'],['git','ls-files','--others','--exclude-standard'],
    ['git','log','-n','3','--format=%h %s'],['git','log','--pretty=fuller'],['git','show','--format=tformat:%an%n%b'],['git','log','--format=format:%H'],['python','-m','pytest','tests','-x','-r','fE','--maxfail=2'],
    // run-020 report-format additions: each only shapes the report, never loads code or writes a file.
    ['python','-m','pytest','-rA'],['python','-m','pytest','-ra'],['python','-m','pytest','-rN'],['python','-m','pytest','-r','aA'],
    ['python','-m','pytest','--quiet'],['python','-m','pytest','--verbose'],['python','-m','pytest','-qq','--verbose'],
    ['python','-m','pytest','--disable-warnings'],['python','-m','pytest','--full-trace'],
    ['python','-m','pytest','--color=no'],['python','-m','pytest','--color=auto'],
    ['python','-m','pytest','--code-highlight=no'],['python','-m','pytest','--capture=no'],['python','-m','pytest','--capture=tee-sys'],
    ['python','-m','pytest','--tbstyle=line'],['python','-m','pytest','--show-capture=no'],['python','-m','pytest','--show-capture=all']])
    assert.equal(authorizeCommand(argv,profile).kind,'allowed',argv.join(' '));
});

test('everything outside the exact tables is denied before execution with the offending argument', ()=>{
  const cases:[string[],string,number|null][]=[
    [[],'ARGUMENT_FORM',null],[['git','status',''],'ARGUMENT_FORM',2],[['git','log','a\nb'],'ARGUMENT_FORM',2],
    [['cmd','/c','dir'],'PROGRAM',0],[['bash','-c','ls'],'PROGRAM',0],[['python.exe','-m','pytest'],'PROGRAM',0],[['powershell'],'PROGRAM',0],
    [['python','-c','print(1)'],'OPTION',1],[['python','-m','pip'],'PROGRAM',2],
    [['python','-m','pytest','-p','evil'],'OPTION',3],[['python','-m','pytest','-c','x.ini'],'OPTION',3],[['python','-m','pytest','-o','addopts=-p x'],'OPTION',3],
    [['python','-m','pytest','--override-ini=x=y'],'OPTION',3],[['python','-m','pytest','--rootdir=..'],'OPTION',3],[['python','-m','pytest','--basetemp=C:\\x'],'OPTION',3],
    [['python','-m','pytest','--junitxml=x.xml'],'OPTION',3],[['python','-m','pytest','--debug'],'OPTION',3],[['python','-m','pytest','--pastebin=all'],'OPTION',3],
    [['python','-m','pytest','--confcutdir=..'],'OPTION',3],[['python','-m','pytest','--'],'OPTION',3],[['python','-m','pytest','-rZ'],'OPTION',3],[['python','-m','pytest','-rfZ'],'OPTION',3],
    [['python','-m','pytest','--tb=bogus'],'VALUE',3],[['python','-m','pytest','--tbstyle=bogus'],'VALUE',3],[['python','-m','pytest','--color=bogus'],'VALUE',3],
    [['python','-m','pytest','--capture=bogus'],'VALUE',3],[['python','-m','pytest','--show-capture=bogus'],'VALUE',3],[['python','-m','pytest','-k'],'VALUE',4],
    [['python','-m','pytest','../x.py'],'POSITIONAL',3],[['python','-m','pytest','C:\\x.py'],'POSITIONAL',3],[['python','-m','pytest','nul'],'POSITIONAL',3],
    [['git','-c','core.pager=x','status'],'SUBCOMMAND',1],[['git','-C','..','status'],'SUBCOMMAND',1],[['git','commit','-m','x'],'SUBCOMMAND',1],[['git'],'SUBCOMMAND',null],
    [['git','diff','--output=x'],'OPTION',2],[['git','diff','--ext-diff'],'OPTION',2],[['git','diff','--textconv'],'OPTION',2],[['git','diff','--no-index'],'OPTION',2],
    [['git','diff','-Oorder.txt'],'OPTION',2],[['git','status','--git-dir=x'],'OPTION',2],[['git','status','--work-tree=x'],'OPTION',2],
    [['git','log','--exec-path=x'],'OPTION',2],
    [['git','log','--format=%G?'],'VALUE',2],[['git','log','--format=%h %+GS'],'VALUE',2],[['git','show','--pretty=format:% GK'],'VALUE',2],
    [['git','log','--format=%-G?'],'VALUE',2],[['git','log','--pretty=myalias'],'VALUE',2],[['git','log','--format='],'VALUE',2],[['git','diff','--outp=x'],'OPTION',2],[['git','status','-5'],'OPTION',2],
    [['git','log','--','../x'],'POSITIONAL',3],[['git','status','--','a','--'],'POSITIONAL',4],[['git','status','|'],'POSITIONAL',2],[['git','log','>out.txt'],'POSITIONAL',2],
    // run-020: the report-format additions must not open the door to code loading, file writes or selection changes.
    [['python','-m','pytest','--lf'],'OPTION',3],[['python','-m','pytest','--cache-show'],'OPTION',3],[['python','-m','pytest','--cache-clear'],'OPTION',3],
    [['python','-m','pytest','--deselect','tests/test_a.py'],'OPTION',3],[['python','-m','pytest','--pyargs','mypkg'],'OPTION',3],
    [['python','-m','pytest','--import-mode=importlib'],'OPTION',3],[['python','-m','pytest','--assert=rewrite'],'OPTION',3],
    [['python','-m','pytest','-W','error'],'OPTION',3],[['python','-m','pytest','--resultlog=x.log'],'OPTION',3],
    [['python','-m','pytest','--setup-plan'],'OPTION',3],[['python','-m','pytest','--force-short-summary'],'OPTION',3],
  ];
  for(const [argv,reason,argument] of cases)assert.deepEqual(authorizeCommand(argv,profile),{kind:'denied',reason,argument},JSON.stringify(argv));
});

test('a command profile pins absolute programs and checkout-only git config', ()=>{
  for(const bad of [{python:'python.exe'},{git:'C:\\Git\\git'},{python:'C:\\"x\\python.exe'},
    {gitConfig:{'core.fsmonitor':'C:\\x.exe'}},{gitConfig:{'core.pager':'less'}},{gitConfig:{'diff.external':'x'}},{gitConfig:{'core.autocrlf':'true; x'}}])
    assert.throws(()=>validateCommandProfile({...profile,...bad} as CommandProfile),{errorClass:'USAGE'},JSON.stringify(bad));
});

test('TT M11: an opted-in profile runs python -c, python FILE.py and node FILE under the same hardening', ()=>{
  const opted:CommandProfile={...profile,pythonScripts:true,node:'C:\\Node\\node.exe'};
  validateCommandProfile(opted);
  const code='import sys\nprint(len(sys.argv))\t# a tab\r\n';
  const inline=authorizeCommand(['python','-c',code,'a b'],opted);
  assert.equal(inline.kind,'allowed');
  if(inline.kind!=='allowed')return;
  assert.deepEqual([inline.command.program,inline.command.application,inline.command.argv],['python',opted.python,[opted.python,'-I','-B','-X','utf8','-c',code,'a b']]);
  assert.deepEqual(inline.command.environment,{NoDefaultCurrentDirectoryInExePath:'1'});
  const file=authorizeCommand(['python','tools/check.py','--strict','x'],opted);
  assert.deepEqual(file.kind==='allowed'&&file.command.argv,[opted.python,'-I','-B','-X','utf8','tools/check.py','--strict','x']);
  const probe=authorizeCommand(['node','gate-probe/run.mjs','--case','a'],opted);
  assert.deepEqual(probe.kind==='allowed'&&[probe.command.program,probe.command.application,probe.command.argv],['node',opted.node,[opted.node,'gate-probe/run.mjs','--case','a']]);
  for(const argv of [['node','x.js'],['node','x.CJS'],['python','X.PY'],['python','-m','pytest','-q']])assert.equal(authorizeCommand(argv,opted).kind,'allowed',argv.join(' '));
  const cases:[string[],string,number|null][]=[
    [['python','-c'],'VALUE',2],[['python','-c','a\u0000b'],'ARGUMENT_FORM',2],[['python','x.py','a\nb'],'ARGUMENT_FORM',2],[['python','-c','x','a\nb'],'ARGUMENT_FORM',3],
    [['python','-X','dev','x.py'],'OPTION',1],[['python','../x.py'],'POSITIONAL',1],[['python','x.txt'],'POSITIONAL',1],[['python','C:\\x.py'],'POSITIONAL',1],
    [['python'],'POSITIONAL',null],[['node'],'POSITIONAL',null],[['node','--require','x.js','y.js'],'OPTION',1],[['node','-e','1'],'OPTION',1],
    [['node','x.ts'],'POSITIONAL',1],[['node','../x.js'],'POSITIONAL',1],[['npm','test'],'PROGRAM',0],[['python','-m','pip'],'PROGRAM',2],
  ];
  for(const [argv,reason,argument] of cases)assert.deepEqual(authorizeCommand(argv,opted),{kind:'denied',reason,argument},JSON.stringify(argv));
  // Without the opt-in nothing changes: python stays pytest-only and node is not a program at all.
  const plain:[string[],string,number|null][]=[[['python','x.py'],'OPTION',1],[['python','-c','print(1)'],'OPTION',1],[['node','x.js'],'PROGRAM',0]];
  for(const [argv,reason,argument] of plain)assert.deepEqual(authorizeCommand(argv,profile),{kind:'denied',reason,argument},JSON.stringify(argv));
});

test('TT M11: -r takes its summary characters attached in any combination, and nothing else', ()=>{
  for(const argv of [['python','-m','pytest','-q','-rfE'],['python','-m','pytest','-rsxX'],['python','-m','pytest','-rA']])
    assert.equal(authorizeCommand(argv,profile).kind,'allowed',argv.join(' '));
  for(const argv of [['python','-m','pytest','-rfZ'],['python','-m','pytest','-r-f'],['python','-m','pytest','-rfE=x']])
    assert.deepEqual(authorizeCommand(argv,profile).kind,'denied',argv.join(' '));
});

test('TT M11: the toolchain switches put directories on the PATH and the caches in a kept root, for pytest, python and node only', ()=>{
  const tooled:CommandProfile={...profile,pythonScripts:true,node:'C:\\Node\\node.exe',pathEntries:['C:\\Node','C:\\Bun\\bin','C:\\Program Files\\Git\\cmd'],
    cacheRoot:'C:\\Quizs\\gate-cache'};
  validateCommandProfile(tooled);
  const expected={PATH:'C:\\Node;C:\\Bun\\bin;C:\\Program Files\\Git\\cmd',npm_config_cache:'C:\\Quizs\\gate-cache\\npm',
    BUN_INSTALL_CACHE_DIR:'C:\\Quizs\\gate-cache\\bun',npm_config_update_notifier:'false',npm_config_fund:'false',npm_config_audit:'false',
    NoDefaultCurrentDirectoryInExePath:'1'};
  for(const argv of [['python','-c','print(1)'],['python','x.py'],['node','x.mjs']]){
    const decision=authorizeCommand(argv,tooled);
    assert.deepEqual(decision.kind==='allowed'&&decision.command.environment,expected,argv.join(' '));
  }
  const pytest=authorizeCommand(['python','-m','pytest','-q','-rfE'],tooled);
  assert.deepEqual(pytest.kind==='allowed'&&pytest.command.environment,{...expected,PYTEST_DISABLE_PLUGIN_AUTOLOAD:'1'});
  const git=authorizeCommand(['git','status'],tooled);
  assert.equal(git.kind==='allowed'&&git.command.environment.PATH,undefined);
  for(const bad of [{pathEntries:['node']},{pathEntries:['C:\\a;C:\\b']},{pathEntries:['C:\\"x']},{pathEntries:Array.from({length:9},(_,i)=>`C:\\d${i}`)},
    {pathEntries:['C:\\a','C:\\a']},{pathEntries:'C:\\a'},{cacheRoot:'cache'},{cacheRoot:'C:\\a;b'}])
    assert.throws(()=>validateCommandProfile({...profile,...bad} as unknown as CommandProfile),{errorClass:'USAGE'},JSON.stringify(bad));
});

test('TT M16: git diff, log and show take -U<n> like --unified=<n>, and -U with no count or another value is refused', ()=>{
  for(const argv of [['git','diff','-U0'],['git','diff','-U3','HEAD~1','--','src/a.py'],['git','log','-p','-U1','-3'],['git','show','-U0','HEAD'],['git','diff','--unified=0']])
    assert.equal(authorizeCommand(argv,profile).kind,'allowed',argv.join(' '));
  const diff=authorizeCommand(['git','diff','-U0','--cached'],profile);
  assert.deepEqual(diff.kind==='allowed'&&diff.command.argv.slice(-2),['-U0','--cached']);
  const cases:[string[],string,number|null][]=[
    [['git','diff','-U'],'VALUE',2],[['git','diff','-Ux'],'VALUE',2],[['git','diff','-U3x'],'VALUE',2],[['git','diff','-U-1'],'VALUE',2],
    [['git','diff','-U1234567'],'VALUE',2],[['git','diff','-U','3'],'VALUE',2],[['git','show','HEAD','-U'],'VALUE',3],[['git','diff','--unified=x'],'VALUE',2],
    // Only where the long form is allowed: status and rev-parse have no --unified=.
    [['git','status','-U3'],'OPTION',2],[['git','rev-parse','-U0'],'OPTION',2],
  ];
  for(const [argv,reason,argument] of cases)assert.deepEqual(authorizeCommand(argv,profile),{kind:'denied',reason,argument},JSON.stringify(argv));
});

test('TT M11: the opt-ins validate like the pinned programs', ()=>{
  validateCommandProfile({...profile,pythonScripts:false,node:'C:\\Program Files\\nodejs\\node.exe'});
  for(const bad of [{node:'node.exe'},{node:'C:\\Node\\node'},{pythonScripts:'yes'},{pythonScripts:1}])
    assert.throws(()=>validateCommandProfile({...profile,...bad} as unknown as CommandProfile),{errorClass:'USAGE'},JSON.stringify(bad));
});

// Real parsers read the line back: node uses CommandLineToArgvW, Git for Windows uses the mingw runtime's rules.
test('the Windows command line round-trips through real argument parsers', ()=>{
  const values=['plain','with space','quote"inside','trailing\\','trail space\\ ','back\\\\"slash','','中文 参数','emoji😀','a\\b\\c','\\\\server\\share\\','"','\\"','tab\there'];
  const run=(argv:string[])=>{
    const first=windowsCommandLine([argv[0]!]),line=windowsCommandLine(argv);
    return spawnSync(argv[0]!,[line.slice(first.length+1)],{argv0:first,windowsVerbatimArguments:true,encoding:'utf8',windowsHide:true,timeout:10000,
      env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL'}});
  };
  const node=run([process.execPath,'-e','console.log(JSON.stringify(process.argv.slice(1)))',...values]);
  assert.equal(node.status,0,node.stderr);
  assert.deepEqual(JSON.parse(node.stdout),values);
  const git=run([gitExecutable,'rev-parse','--sq-quote',...values]);
  assert.equal(git.status,0,git.stderr);
  assert.deepEqual([...git.stdout.trim().matchAll(/'((?:[^']|'\\'')*)'/gu)].map(match=>match[1]!.replaceAll("'\\''","'")),values);
});
