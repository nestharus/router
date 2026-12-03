import { describe, expect, it } from "vitest";

import { installCommand } from "./installCommands";

describe("installCommand", () => {
  it("launches an interactive prompt rather than placing credentials in shell history", () => {
    for (const shell of ["posix", "powershell"] as const) {
      const command = installCommand("claude", "project", "https://router.example.test", shell);
      expect(command).toContain("--rotate-key");
      expect(command).toContain("--base-url 'https://router.example.test'");
      expect(command).not.toContain("WEAVE_ROUTER_KEY");
    }
  });
});
