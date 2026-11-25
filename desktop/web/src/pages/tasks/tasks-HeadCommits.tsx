// 页头的提交与落地（合同第 4 节）：清单里有 branch-*.json 时读最新的一份写「提交」，
// 有 integrations/<NN>/integration.json 且 landed 为真时写「落地」。两样都没有时这两项整个不渲染，
// 一次 readFile 都不为它调用；读取中不显示，读失败写「—」并在 title 里写明是哪一份没读到。
import { useJsonFiles } from './common-EvidenceReader';
import {
  branchPaths,
  branchRecordOf,
  integrationPath,
  integrationRecordOf,
  latestBranchIndex,
  parseJsonObject,
  shortBranch,
  shortCommit,
  type EvidenceItem,
  type JsonObject,
} from './tasks-evidence';

const DASH = '—';

export interface HeadCommitsProps {
  task: string;
  attempt: string;
  /** logs show 的证据清单。 */
  evidence: readonly EvidenceItem[];
}

interface HeadItem {
  term: string;
  value: string;
  title?: string;
}

export function HeadCommits({ task, attempt, evidence }: HeadCommitsProps) {
  const branches = branchPaths(evidence);
  const integration = integrationPath(evidence);
  const paths = integration == null ? branches : [...branches, integration];
  const files = useJsonFiles<JsonObject>(task, attempt, paths, parseJsonObject);

  const commit = commitItem(branches, files);
  const landed = landedItem(integration, files);

  return (
    <>
      {commit != null && (
        <div className="tasks-detail__meta-item">
          <dt>提交</dt>
          <dd title={commit.title}>{commit.value}</dd>
        </div>
      )}
      {landed != null && (
        <div className="tasks-detail__meta-item">
          <dt>落地</dt>
          <dd title={landed.title}>{landed.value}</dd>
        </div>
      )}
    </>
  );
}

function valueOf(files: Record<string, { status: string; value: JsonObject | null }>, path: string): JsonObject | null {
  const file = files[path];
  if (file == null || file.status !== 'data' || file.value == null) return null;
  return file.value;
}

/** 多份 branch-*.json 取 created_at 最大的那一份。 */
function commitItem(
  branches: readonly string[],
  files: Record<string, { status: string; value: JsonObject | null }>,
): HeadItem | null {
  if (branches.length === 0) return null;
  const times = branches.map((p) => {
    const root = valueOf(files, p);
    return root == null ? null : branchRecordOf(p, root).createdAt;
  });
  const path = branches[latestBranchIndex(branches, times)];
  const root = valueOf(files, path);
  if (root == null) {
    const file = files[path];
    // 读失败写「—」并说明是哪一份；还在读的不显示。
    if (file != null && file.status === 'error') return { term: '提交', value: DASH, title: `没能读到 ${path}` };
    return null;
  }
  const record = branchRecordOf(path, root);
  const branch = shortBranch(record.branch);
  const value = record.commit == null ? branch : `${branch}@${shortCommit(record.commit)}`;
  return { term: '提交', value, title: record.commit ?? path };
}

function landedItem(
  integration: string | null,
  files: Record<string, { status: string; value: JsonObject | null }>,
): HeadItem | null {
  if (integration == null) return null;
  const root = valueOf(files, integration);
  if (root == null) {
    const file = files[integration];
    // 读失败写「—」并说明是哪一份；还在读的不显示。
    if (file != null && file.status === 'error') return { term: '落地', value: DASH, title: `没能读到 ${integration}` };
    return null;
  }
  const record = integrationRecordOf(root);
  if (!record.landed) return null;
  const target = record.target == null ? DASH : shortBranch(record.target);
  const commit = record.commit == null ? DASH : shortCommit(record.commit);
  return { term: '落地', value: `${target}@${commit}`, title: record.commit ?? undefined };
}
