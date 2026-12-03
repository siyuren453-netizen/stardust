// Display labels only. Keep source documents, protocol identifiers, paths and commands intact.
export function stardustDisplayText(text: string, locale?: string): string {
  if (!/t3/i.test(text)) return text;
  const chinese = locale ? /^zh(?:-|$)/i.test(locale) : /\p{Script=Han}/u.test(text);
  const brand = chinese ? "星尘" : "Stardust";
  return text.replace(
    /(?<![a-z0-9_])t3(?:[ \t-]*(?:stardust|code|星尘版?|connect|chat|tools(?:,? inc\.?)?))?(?![a-z0-9_])/gi,
    (match) => {
      if (/connect$/i.test(match)) return chinese ? "第三方远程连接" : "Remote Connect";
      if (/chat$/i.test(match)) return chinese ? "第三方聊天服务" : "the external chat service";
      if (/tools/i.test(match)) return chinese ? "上游服务商" : "the upstream provider";
      return brand;
    },
  );
}
