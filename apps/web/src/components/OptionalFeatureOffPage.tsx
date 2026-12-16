import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";

import { Button } from "./ui/button";

export function OptionalFeatureOffPage({ feature }: { feature: string }) {
  const gt = useGT();
  const navigate = useNavigate();
  const featureLabel =
    feature === "Pull requests"
      ? gt("Pull requests")
      : feature === "Issues"
        ? gt("Issues")
        : gt("Scheduled tasks");
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-xl font-semibold">
        {gt("{feature} is turned off", { feature: featureLabel })}
      </h1>
      <p className="text-muted-foreground">{gt("Turn it on in Settings → Labs.")}</p>
      <Button onClick={() => void navigate({ to: "/settings/labs" })}>{gt("Open Labs")}</Button>
    </div>
  );
}
