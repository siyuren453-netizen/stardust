import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { Button } from "./button";
import { Switch } from "./switch";

it("keeps icon button targets at least 24px", async () => {
  await using _screen = await render(
    <>
      <Button aria-label="micro" size="icon-micro" />
      <Button aria-label="tiny" size="icon-tiny" />
      <Button aria-label="extra small" size="icon-xs" />
    </>,
  );

  for (const label of ["micro", "tiny", "extra small"]) {
    const button = page.getByRole("button", { name: label }).element();
    expect(button.getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
    expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
  }
});

it("keeps the compact switch target at least 24px", async () => {
  await using _screen = await render(<Switch aria-label="Compact switch" size="sm" />);

  const switchElement = page.getByRole("switch", { name: "Compact switch" }).element();
  expect(switchElement.getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
  expect(switchElement.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
});
