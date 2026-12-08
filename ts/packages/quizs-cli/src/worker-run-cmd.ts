import { V2_NORMALIZED_EXIT_CODES } from '@themis/contracts/quizs/v2-launch-manifest';
import { runWorkerV2 } from '@themis/quizs-core/worker-run';
import { runtimeReport } from './runtime.ts';

export async function runWorkerRunArgv(args: readonly string[]): Promise<number> {
  const values: Record<string, string | boolean | undefined> = {};
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (!token.startsWith('-')) {
      process.stderr.write(`quizs worker run does not accept positional argument: ${token}\n`);
      return V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED;
    }
    if (token === '--launch-fd') {
      if (seen.has('launch-fd')) {
        process.stderr.write('Repeated --launch-fd option\n');
        return V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED;
      }
      seen.add('launch-fd');
      const next = args[i + 1];
      if (next !== undefined) {
        values['launch-fd'] = next;
        i++;
      }
      continue;
    }
    if (token.startsWith('--launch-fd=')) {
      if (seen.has('launch-fd')) {
        process.stderr.write('Repeated --launch-fd option\n');
        return V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED;
      }
      seen.add('launch-fd');
      values['launch-fd'] = token.slice('--launch-fd='.length);
      continue;
    }
    const eq = token.indexOf('=');
    const name = (eq >= 0 ? token.slice(0, eq) : token).replace(/^--?/, '');
    seen.add(name || token);
  }
  return runWorkerRunCommand(values, seen);
}

export async function runWorkerRunCommand(
  values: Record<string, string | boolean | undefined>,
  seen: ReadonlySet<string>,
): Promise<number> {
  if (!runtimeReport().supported) {
    process.stderr.write('quizs worker run requires Bun 1.4.2 runtime\n');
    return V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED;
  }
  for (const key of seen) {
    if (key !== 'launch-fd') {
      process.stderr.write(`quizs worker run does not accept --${key}; all parameters arrive via --launch-fd\n`);
      return V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED;
    }
  }
  const launchFd = values['launch-fd'];
  if (typeof launchFd !== 'string' || !/^[0-9]+$/.test(launchFd)) {
    process.stderr.write('quizs worker run requires --launch-fd <integer-handle>\n');
    return V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
  }

  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  process.on('SIGBREAK', cancel);
  try {
    return await runWorkerV2({ launchFd, signal: controller.signal });
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    process.off('SIGBREAK', cancel);
  }
}
