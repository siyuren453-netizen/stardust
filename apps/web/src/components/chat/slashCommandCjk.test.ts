import { describe, expect, it } from "vite-plus/test";

import {
  buildKnownSlashCommandNames,
  normalizeAttachedCjkSlashCommandPrompt,
  splitAttachedCjkSlashCommand,
} from "./slashCommandCjk";

describe("slashCommandCjk", () => {
  it("splits known slash commands immediately followed by Chinese or full-width punctuation", () => {
    expect(splitAttachedCjkSlashCommand("/boost帮我优化这段代码")).toEqual({
      commandName: "boost",
      trailing: "帮我优化这段代码",
      commandEndOffset: 6,
    });
    expect(splitAttachedCjkSlashCommand("/side这个问题怎么看")).toEqual({
      commandName: "side",
      trailing: "这个问题怎么看",
      commandEndOffset: 5,
    });
    expect(splitAttachedCjkSlashCommand("/plan：先列方案")).toEqual({
      commandName: "plan",
      trailing: "：先列方案",
      commandEndOffset: 5,
    });
    expect(splitAttachedCjkSlashCommand("/compact，请保留报错")).toEqual({
      commandName: "compact",
      trailing: "，请保留报错",
      commandEndOffset: 8,
    });
  });

  it("ignores unknown command prefixes, normal ASCII arguments, and paths", () => {
    expect(splitAttachedCjkSlashCommand("/unknown中文")).toBeNull();
    expect(splitAttachedCjkSlashCommand("/中文命令")).toBeNull();
    expect(splitAttachedCjkSlashCommand("/boost")).toBeNull();
    expect(splitAttachedCjkSlashCommand("/boost english")).toBeNull();
  });

  it("recognizes provider-specific slash commands and skills in the known set", () => {
    const known = buildKnownSlashCommandNames(
      [{ name: "review-pr", description: "Review PR" }],
      [
        {
          name: "deep-audit",
          description: "Audit",
          source: "user",
          userInvocable: true,
        } as never,
      ],
    );
    expect(splitAttachedCjkSlashCommand("/review-pr帮我看下PR", known)).toEqual({
      commandName: "review-pr",
      trailing: "帮我看下PR",
      commandEndOffset: 10,
    });
    expect(splitAttachedCjkSlashCommand("/skill:deep-audit检查一下", known)).toEqual({
      commandName: "skill:deep-audit",
      trailing: "检查一下",
      commandEndOffset: 17,
    });
  });

  it("normalizes prompts on submit without altering normal paths or unknown commands", () => {
    expect(normalizeAttachedCjkSlashCommandPrompt("/boost帮我优化")).toBe("/boost 帮我优化");
    expect(normalizeAttachedCjkSlashCommandPrompt("/side这个问题怎么看")).toBe(
      "/side 这个问题怎么看",
    );
    expect(normalizeAttachedCjkSlashCommandPrompt("/plan：先列方案 再实现")).toBe(
      "/plan ：先列方案 再实现",
    );
    expect(normalizeAttachedCjkSlashCommandPrompt("/compact\u3000请保留错误")).toBe(
      "/compact 请保留错误",
    );
    expect(normalizeAttachedCjkSlashCommandPrompt("/boost 已经有空格")).toBe("/boost 已经有空格");
    expect(normalizeAttachedCjkSlashCommandPrompt("/src/中文.ts")).toBe("/src/中文.ts");
    expect(normalizeAttachedCjkSlashCommandPrompt("/notacommand中文")).toBe("/notacommand中文");
  });
});
