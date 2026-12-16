import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";

import { Button } from "./ui/button";

export function OptionalFeatureOffPage({ feature }: { feature: string }) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-xl font-semibold">{gt(`${feature} is turned off`)}</h1>
      <p className="text-muted-foreground">{gt("Turn it on in Settings → Labs.")}</p>
      <Button onClick={() => void navigate({ to: "/settings/labs" })}>{gt("Open Labs")}</Button>
    </div>
  );
}
