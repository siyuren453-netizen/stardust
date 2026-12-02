import * as Option from "effect/Option";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { usePreparedConnection } from "../state/session";
import { ThoughtTranslationBlock } from "./ThoughtTranslationBlock";
import {
  DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
  requestThoughtTranslation,
  useThoughtTranslatorConfig,
} from "./thoughtTranslator";

vi.mock(import("../state/session"), { spy: true });
vi.mock(import("./thoughtTranslator"), { spy: true });

it("translates the clicked snapshot once and translates the complete thought automatically", async () => {
  using _connection = vi.mocked(usePreparedConnection).mockReturnValue(Option.some({} as never));
  using _config = vi.mocked(useThoughtTranslatorConfig).mockReturnValue({
    ...DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
    mode: "machine",
  });
  using translate = vi.mocked(requestThoughtTranslation).mockImplementation(async (input) => ({
    ok: true,
    translatedText: `译文 ${input.text}`,
    fromCache: false,
  }));
  const block = (text: string, isStreaming: boolean) => (
    <ThoughtTranslationBlock
      text={text}
      isStreaming={isStreaming}
      threadRef={null}
      originalNode={<span>{text}</span>}
    />
  );

  await using screen = await render(block("First chunk", true));
  await screen.getByRole("button", { name: /Translate now|立即翻译/ }).click();
  await expect.element(screen.getByText("译文 First chunk")).toBeVisible();

  await screen.rerender(block("First chunk plus another", true));
  await expect.element(screen.getByText("译文 First chunk", { exact: true })).toBeVisible();
  expect(translate).toHaveBeenCalledTimes(1);

  await screen.rerender(block("First chunk plus another", false));
  await expect.element(screen.getByText("译文 First chunk plus another")).toBeVisible();
  expect(translate.mock.calls.map(([input]) => [input.text, input.forceRetry])).toEqual([
    ["First chunk", true],
    ["First chunk plus another", false],
  ]);
});
