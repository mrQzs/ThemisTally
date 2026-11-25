// 范围页签（合同第 4 节）：清单里的 scope.json 列成「改动的文件」三列，越界与提醒各一张表。
// 状态与范围的译名在 tasks-evidence 里；越界与提醒为空时那两节整个不渲染。
import { Table, type TableColumn } from '../../components';
import { EvidenceFile } from './common-EvidenceReader';
import {
  hasPath,
  SCOPE_PATH,
  SCOPE_SCOPE_LABELS,
  SCOPE_STATUS_LABELS,
  scopeOf,
  type EvidenceItem,
  type JsonObject,
  type ScopeFile,
  type ScopeNote,
} from './tasks-evidence';
import './tasks-tabs.css';

const FILE_COLUMNS: readonly TableColumn<ScopeFile>[] = [
  { key: 'path', header: '路径', mono: true },
  { key: 'status', header: '状态' },
  { key: 'scope', header: '范围' },
];

const NOTE_COLUMNS: readonly TableColumn<ScopeNote>[] = [
  { key: 'path', header: '路径', mono: true },
  { key: 'kind', header: '种类' },
  { key: 'detail', header: '说明' },
];

export interface TabScopeProps {
  task: string;
  attempt: string;
  /** logs show 的证据清单。 */
  evidence: readonly EvidenceItem[];
}

export function TabScope({ task, attempt, evidence }: TabScopeProps) {
  const path = hasPath(evidence, SCOPE_PATH) ? SCOPE_PATH : null;
  if (path == null) {
    return (
      <div className="tasks-tab">
        <p className="tasks-tab__empty">这个 attempt 没有范围记录</p>
      </div>
    );
  }
  return (
    <div className="tasks-tab">
      <EvidenceFile key={path} task={task} attempt={attempt} path={path}>
        {(root) => <ScopeBody root={root} />}
      </EvidenceFile>
    </div>
  );
}

function ScopeBody({ root }: { root: JsonObject }) {
  const scope = scopeOf(root);
  return (
    <>
      {scope.files.length === 0 ? (
        <p className="tasks-tab__empty">没有改动的文件</p>
      ) : (
        <div className="tasks-tab__table">
          <Table<ScopeFile>
            className="tasks-tab__table-wrap"
            aria-label="改动的文件"
            columns={FILE_COLUMNS}
            rows={scope.files.map((f) => ({
              path: f.path,
              status: SCOPE_STATUS_LABELS[f.status] ?? f.status,
              scope: SCOPE_SCOPE_LABELS[f.scope] ?? f.scope,
            }))}
            rowKey={(r) => r.path}
            rowHeight={40}
          />
        </div>
      )}
      <ScopeNotes title="越界" notes={scope.violations} />
      <ScopeNotes title="提醒" notes={scope.warnings} />
    </>
  );
}

function ScopeNotes({ title, notes }: { title: string; notes: readonly ScopeNote[] }) {
  if (notes.length === 0) return null;
  return (
    <section className="tasks-tab__notes">
      <h3 className="tasks-tab__notes-title">{title}</h3>
      <div className="tasks-tab__table">
        <Table<ScopeNote>
          className="tasks-tab__table-wrap"
          aria-label={title}
          columns={NOTE_COLUMNS}
          rows={notes}
          rowKey={(r) => r.path}
          rowHeight={40}
        />
      </div>
    </section>
  );
}
