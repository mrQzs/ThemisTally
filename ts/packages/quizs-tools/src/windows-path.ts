import {QuizsError} from '@themis/quizs-contracts';
import {validatePath} from './readonly-tools.ts';

// Reserved even with an extension: older Windows maps NUL.txt to the device, Windows 11 does not, so the rule takes the
// stricter reading. Windows 11 still maps bare relative names (CON, com1, CONIN$), which is how commands in the worktree
// name files, and treats LPT³ as a missing device, so superscript digits are reserved too.
const DEVICE=/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/iu;

// E-14 forms that Windows resolves to an object other than the named file. 8.3 aliases, case identity and Unicode
// normalization are decided on the opened handle by the native layer, not by this string check.
export function validateWorktreePath(path:string):void {
  validatePath(path,false);
  if(path==='.')return;
  for(const part of path.split('/')){
    // A trailing dot or space is stripped by Win32, so "a." would name the file "a".
    if(/[<>"|?*]/u.test(part)||/[. ]$/u.test(part)||DEVICE.test(part.split('.')[0]!.trimEnd()))
      throw new QuizsError('POLICY','Unsupported Windows path form',6);
  }
}
