/**
 * O que faz: Confirma que a instalação entrega uma orientação ao agente sem ativar ou gravar o onboarding.
 * Onde usa: Suite de testes automatizados e CI.
 * Conexões: src/install-handoff.js e package.json.
 * Tabelas: Não aplicável.
 * Data: 28/07/2026.
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const handoffPath = fileURLToPath(new URL("../src/install-handoff.js", import.meta.url));

test("postinstall orienta o agente sem criar metadados globais", (testContext) => {
  const homeDirectory = mkdtempSync(join(tmpdir(), "agent-skills-sync-install-handoff-"));
  testContext.after(() => rmSync(homeDirectory, { recursive: true, force: true }));

  // Usa uma home vazia para provar que o hook apenas imprime orientação e não ativa o onboarding.
  const result = spawnSync(process.execPath, [handoffPath], {
    cwd: join(homeDirectory, "."),
    encoding: "utf8",
    env: { ...process.env, HOME: homeDirectory, USERPROFILE: homeDirectory },
    windowsHide: true
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Instalação concluída em modo passivo/u);
  assert.match(result.stdout, /Deseja ativar o onboarding global/u);
  assert.match(result.stdout, /onboarding plan/u);
  assert.match(result.stdout, /onboarding apply --yes/u);
  assert.equal(existsSync(join(homeDirectory, ".agent-skills-sync")), false);
});
