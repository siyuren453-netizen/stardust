import { createGuardView, guardText } from "./guard.ts";
import { expect, it } from "vite-plus/test";
import { guardImportConnectionAllowed, prepareGuardLoginImport } from "./guardLoginImport.ts";

const accounts = [
  { provider: "codex", id: "a", ref: "ref-a", name: "Example@sample.org · Team" },
  { provider: "claude", id: "b", ref: "ref-b", name: "example@sample.org" },
  { provider: "devin", id: "c", ref: "ref-c", name: "sample" },
] as const;

it("matches the exact site and login, filters existing fields and never forwards unrelated CSV columns", () => {
  const input = [
    "\uFEFFTitle,URL,Username,Password,Notes,OTPAuth",
    'One,https://auth.openai.com/login?other=x,EXAMPLE@sample.org," comma,""quoted"" ",ignore,',
    'Two,https://claude.ai,Example@sample.org,unused,"note\r\nline",otpauth://totp/synthetic',
    "Three,https://app.devin.ai,sample,synthetic,,",
    "Four,https://accounts.google.com,example@sample.org,unrelated,,",
    "Five,https://chatgpt.com.invalid,example@sample.org,unrelated,,",
    "Six,https://chatgpt.com,other@sample.org,unrelated,,",
  ].join("\r\n");
  const result = prepareGuardLoginImport(input, accounts, [
    { account: "ref-b", hasPassword: true, hasOtp: false },
  ]);
  expect(result.items).toEqual([
    {
      account: "a",
      site: "auth.openai.com",
      login: "Example@sample.org",
      password: ' comma,"quoted" ',
    },
    {
      account: "b",
      site: "claude.ai",
      login: "example@sample.org",
      secret: "otpauth://totp/synthetic",
    },
    { account: "c", site: "app.devin.ai", login: "sample", password: "synthetic" },
  ]);
  expect(result.skipped).toBe(3);
});

it("skips ambiguous accounts and conflicting entries, deduplicates exact repeats and rejects malformed exports", () => {
  const row = "sample,https://chatgpt.com,example@sample.org,first,";
  const data = "name,url,username,password,note\n" + row;
  expect(prepareGuardLoginImport(data + "\n" + row, accounts, []).items).toHaveLength(1);
  expect(
    prepareGuardLoginImport(data + "\n" + row.replace("first", "second"), accounts, []).items,
  ).toEqual([]);
  expect(
    prepareGuardLoginImport(data, [...accounts, { ...accounts[0], id: "d" }], []).items,
  ).toEqual([]);
  expect(
    prepareGuardLoginImport(data, accounts, [
      { account: "ref-a", hasPassword: true, hasOtp: false },
    ]).items,
  ).toEqual([]);
  for (const invalid of [
    "url,username,password,password\nhttps://chatgpt.com,x,y,z",
    "url,username\nhttps://chatgpt.com,login",
    data + '\n"unfinished',
    data + ",extra",
    data.replace("first", '"first"trailing'),
  ])
    expect(() => prepareGuardLoginImport(invalid, accounts, [])).toThrow();
});

it("merges complementary fields, ignores exact repeats and refuses conflicting values in either order", () => {
  const rows = [
    "https://chatgpt.com,example@sample.org,one,",
    "https://auth.openai.com,example@sample.org,,two",
  ];
  const check = (lines: string[]) =>
    prepareGuardLoginImport(["URL,Username,Password,OTPAuth", ...lines].join("\n"), accounts, []);
  for (const lines of [rows, [...rows].reverse()]) {
    expect(check(lines)).toMatchObject({
      items: [{ account: "a", password: "one", secret: "two" }],
      skipped: 0,
    });
    expect(check([...lines, ...lines]).items).toHaveLength(1);
    expect(check([...lines, "https://chatgpt.com,example@sample.org,,other"]).items).toEqual([]);
    expect(check([...lines, "https://chatgpt.com,example@sample.org,other,"]).items).toEqual([]);
  }
});

it("allows imports over loopback or HTTPS only", () => {
  for (const base of ["http://127.0.0.1:5000", "http://[::1]", "https://computer.example.org"])
    expect(guardImportConnectionAllowed(base)).toBe(true);
  for (const base of ["http://computer.example.org", "http://192.0.2.1", "", "file:///local"])
    expect(guardImportConnectionAllowed(base)).toBe(false);
});

it("preserves the selection on cancel, blocks confirmation while reading and keeps file errors through an earlier sync", async () => {
  const data = { accounts, codes: [] };
  const next = Promise.withResolvers<typeof data>();
  let count = 0;
  const ops: string[] = [];
  const view = createGuardView(async (op) => {
    ops.push(op);
    if (op === "importLogins") return { updated: 1, skipped: 0 };
    return count++ ? next.promise : data;
  }, guardText("zh"));
  await view.refresh();
  view.tab("codes");
  const pending = view.refresh();
  view.form({ kind: "importLogins", computer: "Mac" });
  await view.pickLogins(async () => "invalid");
  const message = view.snapshot().error;
  expect(message).toContain("CSV");
  next.resolve(data);
  await pending;
  expect(view.snapshot().error).toBe(message);
  const csv = "URL,Username,Password\nhttps://chatgpt.com,example@sample.org,fixture";
  await view.pickLogins(async () => csv);
  const cancel = Promise.withResolvers<string | null>();
  const reading = view.pickLogins(() => cancel.promise);
  view.submit({});
  expect(ops).not.toContain("importLogins");
  cancel.resolve(null);
  await reading;
  expect(view.snapshot().form).toMatchObject({ count: 1 });
  await view.pickLogins(async () => "invalid");
  view.submit({});
  expect(ops).not.toContain("importLogins");
  expect(view.snapshot().form).not.toHaveProperty("count");
});

it("rejects oversized and invalidly encoded exports before matching", () => {
  for (const content of [
    "a".repeat(2000001),
    "url,username,password\nhttps://chatgpt.com,example@sample.org,\uFFFD",
  ]) {
    expect(() => prepareGuardLoginImport(content, accounts, [])).toThrow();
  }
});
