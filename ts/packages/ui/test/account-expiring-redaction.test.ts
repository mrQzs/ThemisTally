import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AccountStore } from "@themis/quizs-auth/accounts";
import { accountRoutes } from "../src/accountroutes.ts";
import type { RunKernel } from "../src/kernel.ts";
import { Sessions } from "../src/localhttp/session.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Gate 2 regression: expiring account status redaction", () => {
  it("preserves status 'expiring' (does not redact to '<redacted>') on GET /api/v1/accounts", async () => {
    const configHome = mkdtempSync(join(tmpdir(), "tt-expiring-reg-"));
    tempDirs.push(configHome);
    const prevVaultBackend = process.env["THEMIS_VAULT_BACKEND"];
    process.env["THEMIS_VAULT_BACKEND"] = "file";

    try {
      const store = new AccountStore({ configHome });
      const soonIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      await store.upsert(
        {
          account_id: "expiring-acct",
          provider: "claude-sub",
          auth_mode: "oauth_pkce",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          expires_at: soonIso,
        },
        {
          access_token: "sk-ant-oat01-regression-secret-12345678",
          refresh_token: "themis_stub_rtok_regression-refresh-12345678",
          token_type: "Bearer",
          expires_at: soonIso,
        },
      );

      const runner: RunKernel = {
        isClosing: false,
        async run() {
          throw new Error("should not invoke kernel");
        },
      };
      const routes = accountRoutes({ configHome, runner });
      const listRoute = routes.find((r) => r.name === "api.accounts.list")!;
      const res = await listRoute.handle(
        { sessions: new Sessions() } as unknown as Parameters<typeof listRoute.handle>[0],
        [],
        { request: new Request("http://127.0.0.1/api/v1/accounts"), body: undefined },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        data: { accounts: Array<{ account_id: string; status: string }> };
      };
      expect(body.ok).toBe(true);
      expect(body.data.accounts).toHaveLength(1);
      expect(body.data.accounts[0]?.account_id).toBe("expiring-acct");
      expect(body.data.accounts[0]?.status).toBe("expiring");
    } finally {
      if (prevVaultBackend === undefined) delete process.env["THEMIS_VAULT_BACKEND"];
      else process.env["THEMIS_VAULT_BACKEND"] = prevVaultBackend;
    }
  });
});
